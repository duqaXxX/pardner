/**
 * The rows of a thread and of a typed word's answer: their heads, turns and lengths, and that the reading read again gives the same
 * rows.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import { replies } from "../../../app/pages/shared/reading/naming.ts";
import { emptyReading, takeViews } from "../../../app/pages/shared/reading/reading.ts";
import { unsettledNote } from "../../../app/pages/shared/reading/thread.ts";
import { channelJoins } from "../../../app/pages/shared/rows/grouping.ts";
import { callKey } from "../../../app/pages/shared/rows/line.ts";
import {
  answered,
  buildRows,
  notDeletedRows,
  type ThreadRow,
} from "../../../app/pages/shared/rows/thread-rows.ts";
import { CHANNEL, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOB, BOT, keyOf, READ, type Ref, Session, START, shape, task } from "./session.ts";

const never = () => false;
const open = () => true;
const notices = (message: Message) => message.body.is === "text" && message.body.say === "notice";
const lines = (count: number) =>
  Array.from({ length: count }, (_, i) => `+line ${i + 1}`).join("\n");
const diff = (body: string) => ({
  preview: { title: "Update(a.txt)", summary: "", body, language: "diff" },
});
/** The rows with every line of the thread open, so that their previews are drawn. */
const openLines = (s: Session, isOpen: (key: string) => boolean = open) =>
  buildRows(
    s.thread,
    never,
    isOpen,
    false,
    new Set(s.thread.items.flatMap((item) => (item.item === "line" ? [callKey(item)] : []))),
  );
const column = <K extends "joins" | "showsHead" | "duration" | "gap">(s: Session, field: K) =>
  s.rows.map((row) => row[field]);

test("a thread with nothing in it has no rows", () => {
  assert.deepEqual(new Session().rows, []);
});

test("a diff of 20,000 lines is one head and rows of 200 lines", () => {
  const s = new Session();
  s.line("Edit", diff(lines(20_000)));
  const rows = openLines(s);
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
  assert.equal(openLines(s, never).length, 1 + 1);
  const key = `call ${keyOf([BOT, 3])}`;
  assert.equal(openLines(s, (k) => k === key).length, 1 + 3);
  s.line("Edit", diff(lines(4)));
  assert.equal(openLines(s, never).length, 2 + 2, "4 lines are one row, whole");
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
  for (let i = 0; i < 12; i++) s.unreadable(BOT, line, "line-change");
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
  s.turnEnd("5s");
  assert.deepEqual(column(s, "showsHead"), [true, false, true, false]);
  assert.deepEqual(column(s, "duration"), [undefined, undefined, "5s", undefined]);
});

test("a single unreadable message is a head with a message's gap", () => {
  const s = new Session();
  s.typed("one");
  s.put("text", BOT, {}, { inThread: true });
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
  s.turnEnd();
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
  s.put("request", BOT, { at: 0, title: "Allow?", request: {} }, { re: s.turn, inThread: true });
  assert.equal(s.rows[0]?.content.is, "message");
  assert.equal(s.rows[0]?.head, undefined);
});

test("the length stands beside the time of the bot's answer", () => {
  const s = new Session();
  s.answer();
  s.turnEnd();
  assert.deepEqual(column(s, "duration"), ["4s"]);
});

test("a turn of calls alone gives its length to the head over its first call, never a person's (#136)", () => {
  const s = new Session();
  s.typed("one");
  s.line("Read: a.txt");
  s.turnEnd();
  assert.deepEqual(column(s, "duration"), [undefined, "4s"]);
});

test("a turn-end message with no length draws no row and gives none", () => {
  const s = new Session();
  s.typed("one");
  s.turnEnd("");
  assert.equal(s.rows.length, 1);
  s.answer();
  s.turnEnd("");
  assert.equal(s.rows.at(-1)?.duration, undefined);
});

test("a person's prompt closes the turn, so that a later length is not the earlier answer's", () => {
  const s = new Session();
  s.part(0xa1);
  s.typed("/stop");
  s.line("Read: a.txt");
  s.turnEnd("9s");
  assert.deepEqual(column(s, "duration"), [undefined, undefined, "9s"]);
});

test("a work's end closes its turn and the next one has its own head and length", () => {
  const s = new Session();
  s.part(0xa1);
  s.turnEnd("4s");
  s.line("Read: a.txt");
  s.turnEnd("9s");
  assert.deepEqual(column(s, "duration"), ["4s", "9s"]);
  assert.ok(s.rows[1]?.showsHead);
});

// MARK: the length on a line of its own

const lined = (s: Session) => buildRows(s.thread, never, open, true);
const kinds = (rows: readonly ThreadRow[]) => rows.map((row) => row.content.is);
const words = (rows: readonly ThreadRow[]) =>
  rows.flatMap(({ content }) => (content.is === "worked" ? [content.duration] : []));

test("the thread's length is a row after the turn's last row, and no head carries it", () => {
  const s = new Session();
  s.typed("one");
  s.line("Read: a.txt");
  s.answer();
  s.turnEnd("9s");
  const rows = lined(s);
  assert.deepEqual(kinds(rows), ["message", "line", "segment", "worked"]);
  assert.deepEqual(words(rows), ["9s"]);
  assert.ok(
    rows.every((row) => row.duration === undefined),
    "no head carries the length",
  );
  const end = rows.at(-1);
  assert.equal(end?.head, undefined);
  assert.equal(end?.time, undefined, "it opens no day");
  assert.equal(end?.showsHead, false);
  assert.equal(end?.joins, false);
  assert.equal(end?.gap, "group", "as far under as the blocks of a reply");
});

test("a length after a call stands under it, a person's message inside the turn included", () => {
  const s = new Session();
  s.line("Read: a.txt");
  s.turnEnd("4s");
  assert.deepEqual(kinds(lined(s)), ["line", "worked"]);
  const t = new Session();
  t.line("Read: a.txt");
  t.typed("and also this");
  t.turnEnd("9s");
  // The person's message took the turn's head away: the length was shown nowhere before.
  assert.deepEqual(column(t, "duration"), [undefined, undefined]);
  assert.deepEqual(words(lined(t)), ["9s"]);
  assert.equal(lined(t).at(-1)?.content.is, "worked");
});

test("each turn has its own length row, and a turn-end with no length or no turn-end has none", () => {
  const s = new Session();
  s.part(0xa1);
  s.turnEnd("4s");
  s.part(0xa2);
  s.turnEnd("9s");
  assert.deepEqual(words(lined(s)), ["4s", "9s"]);
  assert.equal(
    new Set(lined(s).map((row) => row.id)).size,
    lined(s).length,
    "each has an identity",
  );
  const empty = new Session();
  empty.answer();
  empty.turnEnd("");
  assert.deepEqual(kinds(lined(empty)), ["segment"]);
  // A stopped or interrupted turn writes no turn-end message.
  const stopped = new Session();
  stopped.answer();
  assert.deepEqual(kinds(lined(stopped)), ["segment"]);
});

test("the channel's rows keep the length on the head, as before", () => {
  const s = new Session();
  s.answer();
  s.turnEnd();
  assert.deepEqual(kinds(s.rows), ["segment"]);
  assert.deepEqual(column(s, "duration"), ["4s"]);
});

test("each idle turn has its head and its length", () => {
  const s = new Session();
  s.part(0xa1);
  s.turnEnd("4s");
  s.part(0xa2);
  s.turnEnd("9s");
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
  const root = s.put("text", ALICE, { markdown: "root" });
  const reply = (from: number, body: object | undefined) =>
    s.put("text", from, body, { thread: root, re: root });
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
  s.turnEnd("3s");
  assert.equal(word(s).rows[0]?.duration, "3s", "the call's row carries it");
  assert.equal(word(s).worked, "Worked for 3s");
  const t = new Session();
  t.answer();
  t.turnEnd("3s");
  assert.equal(word(t).worked, "Worked for 3s");
});

test("a word's answer that starts with a text or a lone unreadable message says its length once, beside its time", () => {
  const s = new Session();
  s.text("Done.");
  s.turnEnd("3s");
  assert.equal(word(s).rows[0]?.duration, "3s");
  assert.equal(word(s).worked, undefined);
  const t = new Session();
  t.put("text", BOT, {}, { inThread: true });
  t.turnEnd("3s");
  assert.equal(word(t).rows[0]?.duration, "3s");
  assert.equal(word(t).worked, undefined);
});

test("a word's answer with no length says none", () => {
  const s = new Session();
  s.answer();
  assert.equal(word(s).worked, undefined);
});

/** A session whose bot ended its turn with no text, or did not run its prompt. */
const settled = (row: "ended" | "not-run" | "closing", body: object) => {
  const s = new Session();
  s.put(row, BOT, body, { re: row === "not-run" ? s.prompt : s.turn });
  return s;
};

test("a word's answer says that its prompt was cut or never run, and nothing otherwise", () => {
  const state = (s: Session) => word(s).state;
  assert.equal(state(settled("ended", { ended: "stopped" })), "Interrupted");
  assert.equal(state(settled("not-run", {})), "Not run");
  assert.equal(state(settled("closing", { texts: ["Done."] })), undefined);
  assert.equal(state(new Session()), undefined, "running");
  assert.equal(answered(new Session().thread, "unknown", open).state, undefined);
});

const refOfPrompt = (s: Session) => {
  const ref = refOfKey(keyOf(s.prompt));
  assert.ok(ref, "the prompt's key names a reference");
  return ref;
};

test("a word's answer and a session's note say why a removal stopped or refused its prompt, and no other cut or not-read does", () => {
  const removedCut = settled("ended", { ended: "removed" });
  assert.equal(
    answered(removedCut.thread, keyOf(removedCut.prompt), open).reason,
    "Stopped: the device that started it was removed.",
  );
  assert.equal(answered(removedCut.thread, keyOf(removedCut.prompt), open).state, "Interrupted");
  const removedRead = settled("not-run", { why: "removed" });
  assert.equal(
    answered(removedRead.thread, keyOf(removedRead.prompt), open).reason,
    "Not run: the device that sent it was removed.",
  );
  for (const [row, body] of [
    ["ended", { ended: "stopped" }],
    ["not-run", {}],
    ["ended", { ended: "failed" }],
    ["not-run", { why: "unreadable" }],
  ] as const) {
    const s = settled(row, body);
    assert.equal(answered(s.thread, keyOf(s.prompt), open).reason, undefined, JSON.stringify(body));
  }
  // The note over a session's summary: a run the bot started and a removal cut.
  assert.equal(
    unsettledNote(removedCut.thread, refOfPrompt(removedCut)),
    "Stopped: the device that started it was removed.",
  );
  const plain = settled("ended", { ended: "stopped" });
  assert.equal(unsettledNote(plain.thread, refOfPrompt(plain)), "Interrupted");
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
  s.turnEnd("9s");
  s.put("text", ALICE, { markdown: "top one" });
  s.put("text", ALICE, { markdown: "top two" });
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

test("a finished call with a failed hook under it folds with the calls around it", () => {
  const s = new Session();
  s.call("Bash: a", { status: "complete" }, READ);
  s.call(
    "Bash: b",
    {
      status: "complete",
      hookFailures: [{ title: "PreToolUse:Bash hook failed", line: "l", text: "l", count: 1 }],
    },
    READ,
  );
  s.call("Bash: c", { status: "complete" }, READ);
  assert.deepEqual(shape(s.rows), ["fold(3) Read 3 files"]);
});

// MARK: a message the owner sent anyway (#575)

/** A session whose held message asked `Send anyway?`, after a text of the bot, so that what comes next can join it. */
function held(type = "hold") {
  const s = new Session();
  s.text("Before.");
  const request = s.put(
    "request",
    BOT,
    { at: 0, title: "Send anyway?", request: { type, link: "" } },
    { re: s.turn, inThread: true },
  );
  return { s, request };
}

const press = (s: Session, request: [number, number], answer: object = { send: true }) =>
  s.put("decision", ALICE, { answer: { type: "hold", ...answer } }, { re: request, to: BOT });
/** What became of the request's card: the bot took the answer, took the card back, or says why not. */
const outcome = (s: Session, request: [number, number], body: object = { answered: true }) =>
  s.put("outcome", BOT, body, { re: request, inThread: true });
const cards = (s: Session) =>
  s.rows.filter(({ content }) => content.is === "message" && content.message.body.is === "request")
    .length;

test("a confirmed Send anyway draws no card, counts no reply and leaves the next text joined", () => {
  const { s, request } = held();
  press(s, request);
  outcome(s, request);
  s.text("After.");
  const without = new Session();
  without.text("Before.");
  without.text("After.");
  assert.equal(cards(s), 0);
  assert.deepEqual(shape(s.rows), shape(without.rows));
  assert.deepEqual(column(s, "joins"), column(without, "joins"));
  assert.deepEqual(column(s, "showsHead"), column(without, "showsHead"));
  assert.deepEqual(column(s, "gap"), column(without, "gap"));
  assert.equal(replies(s.thread), replies(without.thread));
});

test("a confirmed Send anyway between two finished calls leaves them one fold", () => {
  const s = new Session();
  s.call("Read: a", {}, READ);
  const request = s.put(
    "request",
    BOT,
    { at: 0, title: "Send anyway?", request: { type: "hold", link: "" } },
    { re: s.turn, inThread: true },
  );
  s.call("Read: b", {}, READ);
  press(s, request);
  outcome(s, request);
  assert.deepEqual(shape(s.rows), ["fold(2) Read 2 files"]);
});

test("the card stays until the bot confirmed Send anyway, and after Don't send", () => {
  const stays = (name: string, after: (s: Session, request: [number, number]) => void) => {
    const { s, request } = held();
    after(s, request);
    assert.equal(cards(s), 1, name);
    assert.equal(replies(s.thread), 0, name);
  };
  stays("waiting", () => {});
  stays("sending", (s, request) => press(s, request));
  stays("taken back", (s, request) => {
    press(s, request);
    outcome(s, request, { withdrawn: true });
  });
  stays("refused", (s, request) => {
    press(s, request);
    outcome(s, request, { markdown: "The bot is no longer waiting for this answer." });
  });
  stays("not delivered", (s, request) => {
    const reply = press(s, request);
    s.put("not-run", BOT, {}, { re: reply, inThread: true });
  });
  stays("Don't send", (s, request) => {
    press(s, request, { send: false });
    outcome(s, request);
  });
  stays("withdrawn", (s, request) => outcome(s, request, { withdrawn: true }));
  stays("answered with no reply", (s, request) => outcome(s, request));
  stays("an answer that cannot be read", (s, request) => {
    press(s, request, { send: "yes" });
    outcome(s, request);
  });
});

test("another request answered with a send is still drawn", () => {
  const { s, request } = held("terminal");
  press(s, request);
  outcome(s, request);
  assert.equal(cards(s), 1);
});

/** The rows of `s` that say a deletion of `targets` was refused, each as its kind. */
const saidNotDeleted = (s: Session, ...targets: Ref[]): string[] => {
  const refused = new Map(targets.map((ref) => [keyOf(ref), "Not deleted."]));
  const said = notDeletedRows(s.thread, s.rows, refused);
  return s.rows.flatMap((row) => (said.has(row.id) ? [row.content.is] : []));
};

test("a refused deletion is said once for a turn no prompt opened, whatever its rows are", () => {
  const s = new Session();
  const start = s.put("started", BOT, {}, { inThread: true });
  const own = { re: start, inThread: true };
  s.put("line", BOT, { at: 0, ...task("Bash: ls") }, own);
  s.put("request", BOT, { title: "Run it?" }, own);
  assert.deepEqual(saidNotDeleted(s, start), ["line"]);

  const two = new Session();
  const turn = two.put("started", BOT, {}, { inThread: true });
  const of = { re: turn, inThread: true };
  two.put("piece", BOT, { at: 0, markdown: "One." }, of);
  two.put("line", BOT, { at: 1, ...task("Bash: ls") }, of);
  two.put("piece", BOT, { at: 1, markdown: "Two." }, of);
  assert.deepEqual(two.rows.filter((row) => row.content.is === "segment").length, 2);
  assert.deepEqual(saidNotDeleted(two, turn), ["segment"]);
});

test("a refused deletion is said on the message it named, the daemon's own line included, and on no reply to it", () => {
  const s = new Session();
  s.text("Looking.");
  s.call();
  // The opening prompt is no row of these: its own message says it.
  assert.deepEqual(saidNotDeleted(s, s.prompt), []);
  const notice = s.put("text", BOT, { say: "stopped", markdown: "Stopped." }, { inThread: true });
  const typed = s.typed("and this");
  assert.deepEqual(saidNotDeleted(s, notice, typed), ["message", "message"]);
  assert.deepEqual(saidNotDeleted(s), []);
});
