/**
 * What the parity oracle cannot see of `thread.ts` (R2 trial plan, 1): that a fold copies only what it writes, so an unchanged thread, item or
 * map keeps its object; that a thread holds no copy of the person's devices; and the bot's line under the opening prompt. What a thread says
 * after a fold is the oracle's (`parity/parity.test.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import { type Message, readMessage, refOf } from "../../../app/pages/shared/reading/message.ts";
import {
  type AnswerGroup,
  type FoldContext,
  isRunLine,
  isTurnEnd,
  newThread,
  shownOf,
  type Thread,
  ThreadDraft,
  threadState,
  trusts,
} from "../../../app/pages/shared/reading/thread.ts";
import { linear } from "../../support/linear-time.ts";
import { hexOf, messageView, type ViewOptions } from "./fixtures.ts";

const ALICE = 2;
const BOT = 3;
const NONE: FoldContext = {
  own: new Set(),
  ownBots: new Set(),
  goneBots: new Set(),
  goneApps: new Set(),
};
const ROOT: [number, number] = [ALICE, 10];

const message = (options: ViewOptions): Message => {
  const read = readMessage(messageView(options));
  assert.ok(read, "the view reads");
  return read;
};

const inRoot = { thread: ROOT } as const;

/** A thread with alice's prompt to the bot as its root, which the bot started. */
function started(): Thread {
  const root = message({
    row: "prompt",
    text: { text: "go" },
    sender: ALICE,
    name: 10,
    to: BOT,
    position: 1,
  });
  const draft = new ThreadDraft(newThread(root.key));
  draft.setRoot(root, NONE);
  draft.take(root, NONE);
  draft.take(
    message({ row: "started", text: {}, sender: BOT, name: 11, re: ROOT, position: 2 }),
    NONE,
  );
  return draft.thread();
}

/** The start of `started`'s turn. */
const TURN: [number, number] = [BOT, 11];

/** A message of the thread's bot about `re`, at `position`. */
const says = (
  row: NonNullable<ViewOptions["row"]>,
  text: object,
  position: number,
  re: [number, number] = TURN,
): Message => message({ row, text, sender: BOT, name: position + 20, re, position, ...inRoot });

const part = (markdown: string, position: number, from = BOT, turn = 0xaa): Message =>
  message({
    row: "piece",
    text: { at: 0, markdown },
    sender: from,
    name: position,
    re: [from, turn],
    position,
    ...inRoot,
  });

test("messages design 6: a start this version cannot read still starts its turn, which its closing message answers", () => {
  for (const text of [{ needed: ["later"] }, undefined]) {
    const root = message({
      row: "prompt",
      text: { text: "go" },
      sender: ALICE,
      name: 10,
      to: BOT,
      position: 1,
    });
    const draft = new ThreadDraft(newThread(root.key));
    draft.setRoot(root, NONE);
    draft.take(root, NONE);
    draft.take(
      message({ row: "started", text, sender: BOT, name: 11, re: ROOT, position: 2 }),
      NONE,
    );
    draft.take(says("closing", { texts: ["done"] }, 3), NONE);
    const thread = draft.thread();
    assert.equal(thread.prompts.get(root.key), "answered", JSON.stringify(text));
    assert.equal(thread.items.length, 1, "the start is no row: the reply alone is drawn");
  }
});

test("a draft that nothing changed gives back the thread it started from", () => {
  const thread = started();
  const draft = new ThreadDraft(thread);
  assert.equal(draft.thread(), thread);
  // A start of another bot, its piece and an end of its own change nothing.
  draft.take(
    message({ row: "started", text: {}, sender: 4, name: 20, re: ROOT, position: 3 }),
    NONE,
  );
  draft.take(part("x", 4, 4), NONE);
  assert.equal(draft.thread(), thread, "the thread is the same object");
});

test("a turn's end ends its own reply alone, and the closing message that comes later counts for nothing", () => {
  const draft = new ThreadDraft(started());
  draft.take(part("cut here", 3, BOT, 11), NONE);
  draft.take(part("another reply", 4), NONE);
  const done = () =>
    draft.thread().items.flatMap((item) => (item.item === "answer" ? [item.done] : []));
  assert.deepEqual(done(), [false, false]);
  draft.take(says("ended", { ended: "stopped" }, 5), NONE);
  assert.deepEqual(done(), [true, false], "the other reply is still written");
  const prompt = refKey(refOf(started().root as Message));
  assert.equal(draft.thread().prompts.get(prompt), "cut");
  // The first end counts (messages design 6).
  draft.take(says("closing", { texts: ["late"] }, 6), NONE);
  assert.equal(draft.thread().prompts.get(prompt), "cut");
  assert.deepEqual(done(), [true, false]);
});

test("a fold copies what it writes and leaves the rest as it was", () => {
  const first = started();
  const draft = new ThreadDraft(first);
  draft.take(
    message({
      row: "text",
      text: { say: "notice", markdown: "n" },
      sender: BOT,
      name: 30,
      position: 3,
      ...inRoot,
    }),
    NONE,
  );
  draft.take(part("one ", 4), NONE);
  const second = draft.thread();
  assert.notEqual(second, first);
  assert.equal(second.prompts, first.prompts, "no prompt moved: the map is the same object");
  assert.equal(second.requests, first.requests);
  assert.equal(second.started, first.started);
  assert.equal(first.items.length, 0, "the thread the draft started from is not written");
  // A part to the answer already standing replaces that item only; the notice before it keeps its object.
  const next = new ThreadDraft(second);
  next.take(part("more", 5), NONE);
  const third = next.thread();
  assert.equal(third.items.length, 2);
  assert.equal(third.items[0], second.items[0], "the notice is the same object");
  assert.notEqual(third.items[1], second.items[1], "the answer is a new one");
  assert.equal(
    third.segments,
    second.segments,
    "the part joined a segment: its index is as it was",
  );
  assert.equal(third.lineIndex, second.lineIndex);
  assert.equal(
    (second.items[1] as { markdown: string }).markdown,
    "one ",
    "the item the draft started from is not written",
  );
});

test("a batch of messages copies each collection once", () => {
  const first = started();
  const draft = new ThreadDraft(first);
  draft.take(part("a", 3), NONE);
  const after = draft.thread();
  draft.take(part("b", 4), NONE);
  draft.take(part("c", 5), NONE);
  const batch = draft.thread();
  assert.equal(
    batch.items,
    after.items,
    "the items array was copied by the first message, and written in place after it",
  );
  assert.equal(batch.items.length, 1, "three parts, one segment");
  assert.equal((batch.items[0] as { markdown: string }).markdown, "abc");
});

test("a thread keeps no copy of the person's devices: the sets are read when a fold runs", () => {
  const thread = started();
  const req = message({
    row: "request",
    text: { at: 0, title: "Allow?", request: { type: "permission" } },
    sender: BOT,
    name: 40,
    re: TURN,
    position: 3,
    ...inRoot,
  });
  const draft = new ThreadDraft(thread);
  draft.take(req, NONE);
  const asked = draft.thread();
  const reply = message({
    row: "decision",
    text: { answer: { type: "permission", allow: true } },
    to: BOT,
    sender: 6,
    name: 41,
    re: [BOT, 40],
    position: 4,
  });
  assert.equal(trusts(asked, reply.sender, NONE), false);
  assert.equal(trusts(asked, reply.sender, { ...NONE, own: new Set([hexOf(6, 32)]) }), true);
  // The same thread, folded with the sets that name the device: its reply counts, and the first fold did not keep the sets.
  const again = new ThreadDraft(asked);
  again.take(reply, { ...NONE, own: new Set([hexOf(6, 32)]) });
  assert.equal(again.thread().requests.get(refKey(refOf(req)))?.is, "replied");
  assert.equal(
    asked.requests.get(refKey(refOf(req)))?.is,
    "open",
    "the thread folded before is not changed",
  );
});

test("the bot's line that names the opening prompt and no thread is an item, the first sign unless one came before, and takes the hint away", () => {
  const thread = started();
  const hinted = new ThreadDraft(thread);
  const guess = message({
    row: "next",
    text: { next: "a guess" },
    sender: BOT,
    name: 50,
    position: 3,
    field: { slot: "next", senderKind: "bot" },
    ...inRoot,
  });
  hinted.takeField(guess);
  assert.equal(hinted.thread().hint, "a guess");
  const line = message({
    row: "text",
    text: { say: "notice", markdown: "word" },
    sender: BOT,
    name: 51,
    re: ROOT,
    position: 4,
  });
  const bare = new ThreadDraft(newThread(refKey(refOf(thread.root as Message))));
  bare.setRoot(thread.root as Message, NONE);
  bare.take(line, NONE);
  assert.equal(bare.thread().settlement, "no-session");
  hinted.take(line, NONE);
  const after = hinted.thread();
  assert.equal(after.hint, undefined);
  assert.equal(after.items.at(-1), line);
  assert.equal(after.lastReply, line.time);
  // A sign that came first stays the first.
  const signed = new ThreadDraft(thread);
  signed.take(part("p", 3), NONE);
  signed.take(line, NONE);
  assert.equal(signed.thread().settlement, "session");
});

test("a work's end and a scheduled run's line of the session's bot are named as such, and of nobody else", () => {
  const thread = started();
  const turnEnd = (from: number) =>
    message({
      row: "work-done",
      text: { duration: "1m" },
      sender: from,
      name: 80,
      position: 3,
      ...inRoot,
    });
  const run = (from: number) =>
    message({
      row: "line",
      text: { at: 0, title: "Running", status: "complete", scheduledAt: 1_700_000_000_000 },
      sender: from,
      name: 81,
      position: 4,
      ...inRoot,
    });
  assert.equal(isTurnEnd(thread, turnEnd(BOT)), true);
  assert.equal(isTurnEnd(thread, turnEnd(4)), false);
  assert.equal(isTurnEnd(thread, run(BOT)), false);
  assert.equal(isRunLine(thread, run(BOT)), true);
  assert.equal(isRunLine(thread, run(4)), false);
  // A thread with no bot (a text between people) names none.
  assert.equal(isTurnEnd(newThread("t"), turnEnd(BOT)), false);
});

test("a text between people has no bot, and its thread is idle", () => {
  const hello = message({
    row: "text",
    text: { markdown: "hello" },
    sender: ALICE,
    name: 90,
    position: 1,
  });
  const draft = new ThreadDraft(newThread(hello.key));
  draft.setRoot(hello, NONE);
  draft.take(hello, NONE);
  const thread = draft.thread();
  assert.equal(thread.bot, undefined);
  assert.equal(threadState(thread), "idle");
});

test("a message that changes nothing gives back the thread it started from", () => {
  const answer = says("closing", { texts: ["hello"] }, 4);
  const first = new ThreadDraft(started());
  first.take(part("hel", 3, BOT, 11), NONE);
  first.take(answer, NONE);
  const answered = first.thread();
  assert.equal(
    answered.prompts.get(refKey({ device: hexOf(ALICE, 32), name: hexOf(10, 16) })),
    "answered",
  );
  // The same closing message delivered a second time: its turn has ended.
  const again = new ThreadDraft(answered);
  again.take(answer, NONE);
  assert.equal(again.thread(), answered, "a redelivered answer is the same thread");
});

test("an outcome taken twice changes nothing the second time", () => {
  const request = says("request", { at: 0, title: "Allow?", request: { type: "permission" } }, 3);
  const outcome = (position: number) =>
    says("outcome", { markdown: "rewritten" }, position, [BOT, 23]);
  const first = new ThreadDraft(started());
  first.take(request, NONE);
  first.take(outcome(5), NONE);
  const rewrote = first.thread();
  assert.equal(rewrote.requests.get(refKey(refOf(request)))?.is, "rewritten");
  const same = new ThreadDraft(rewrote);
  same.take(outcome(6), NONE);
  assert.equal(same.thread(), rewrote, "the first outcome counts");
});

test("a prompt delivered again changes nothing", () => {
  const root = message({
    row: "prompt",
    text: { text: "go" },
    sender: ALICE,
    name: 10,
    to: BOT,
    position: 1,
  });
  const first = new ThreadDraft(newThread(root.key));
  first.setRoot(root, NONE);
  first.take(root, NONE);
  const once = first.thread();
  const again = new ThreadDraft(once);
  again.take(root, NONE);
  assert.equal(again.thread(), once);
});

// A streamed segment is read again at each of its parts, however long it has grown.
test("a segment's text is cut at its two edges, without reading it Character by Character", (t) => {
  const segmented = t.mock.method(Intl.Segmenter.prototype, "segment");
  const shown = (markdown: string) => shownOf({ markdown } as AnswerGroup);
  assert.equal(shown("\r\n\nfirst\n\nsecond\n\r\n"), "first\n\nsecond");
  assert.equal(shown("\n\r\n"), "");
  assert.equal(shown(""), "");
  assert.equal(segmented.mock.callCount(), 0);
  const run = linear((size) => `a${"\n".repeat(size)}b`, shown);
  assert.equal(run.length, 1_000_002);
});

test("the mark of a work's end draws nothing, counts nothing and moves no time", () => {
  const draft = new ThreadDraft(started());
  draft.take(part("words", 3), NONE);
  const before = draft.thread();
  const after = new ThreadDraft(before);
  const mark = (from: number, name: number) =>
    message({
      row: "work-done",
      text: { durationMs: 4000 },
      sender: from,
      name,
      position: name,
      time: 1_800_000_000_000,
      ...inRoot,
    });
  after.take(mark(BOT, 51), NONE);
  assert.equal(after.thread(), before, "the thread is the same object");
  // Another sender's, a second bot's in the thread among them, draws nothing either.
  const other = new ThreadDraft(before);
  other.take(mark(ALICE, 52), NONE);

  assert.deepEqual(other.thread().items, before.items);
});
