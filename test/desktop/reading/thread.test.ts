/**
 * What the parity oracle cannot see of `thread.ts` (R2 trial plan, 1): that a fold copies only what it writes, so an unchanged thread, item or
 * map keeps its object; that a thread holds no copy of the person's devices; and the paths a thread takes from the channel (`takeLine`, the words
 * the app sent) whose routing waits for R2b. What a thread says after a fold is the oracle's (`parity/parity.test.ts`).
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
import { answerNameOf } from "./parity/reading-fold.ts";

const ALICE = 2;
const BOT = 3;
const NONE: FoldContext = { own: new Set(), ownBots: new Set(), goneBots: new Set() };
const ROOT: [number, number] = [ALICE, 10];

const message = (options: ViewOptions): Message => {
  const read = readMessage(messageView(options));
  assert.ok(read, "the view reads");
  return read.kind === 2 ? { ...read, answerName: answerNameOf(refOf(read)) } : read;
};

const inRoot = { thread: ROOT } as const;

/** A thread with alice's prompt to the bot as its root, which the bot started. */
function started(): Thread {
  const root = message({
    kind: 2,
    text: { text: "go" },
    sender: ALICE,
    name: 10,
    to: BOT,
    position: 1,
  });
  const draft = new ThreadDraft(newThread(root.key));
  draft.setRoot(root, NONE);
  draft.take(root, NONE);
  draft.take(message({ kind: 3, text: {}, sender: BOT, name: 11, re: ROOT, position: 2 }), NONE);
  return draft.thread();
}

const part = (markdown: string, position: number, from = BOT): Message =>
  message({
    kind: 4,
    text: { markdown },
    sender: from,
    name: position,
    re: [from, 0xaa],
    position,
    ...inRoot,
  });

test("a draft that nothing changed gives back the thread it started from", () => {
  const thread = started();
  const draft = new ThreadDraft(thread);
  assert.equal(draft.thread(), thread);
  // A start of another bot, a part that names another device's answer and an edit that names no request change nothing.
  draft.take(message({ kind: 3, text: {}, sender: 4, name: 20, re: ROOT, position: 3 }), NONE);
  draft.take(part("x", 4, 4), NONE);
  assert.equal(draft.thread(), thread, "the thread is the same object");
});

test("a cut ends the reply to its own prompt alone, and the answer that comes later still counts", () => {
  const draft = new ThreadDraft(started());
  const answer = {
    device: hexOf(BOT, 32),
    name: answerNameOf({ device: hexOf(ALICE, 32), name: hexOf(10, 16) }),
  };
  draft.take({ ...part("cut here", 3), re: answer }, NONE);
  draft.take(part("another reply", 4), NONE);
  const done = () =>
    draft.thread().items.flatMap((item) => (item.item === "answer" ? [item.done] : []));
  assert.deepEqual(done(), [false, false]);
  const says = (kind: number, text: object, position: number) =>
    message({ kind, text, sender: BOT, name: position + 20, re: ROOT, position, ...inRoot });
  draft.take(says(6, {}, 5), NONE);
  assert.deepEqual(done(), [true, false], "the other reply is still written");
  const closing = { ...says(5, { markdown: "" }, 6), name: answer.name };
  draft.take({ ...closing, key: refKey(answer) }, NONE);
  assert.equal(draft.thread().prompts.get(refKey(refOf(started().root as Message))), "answered");
  assert.deepEqual(done(), [true, false]);
});

test("a fold copies what it writes and leaves the rest as it was", () => {
  const first = started();
  const draft = new ThreadDraft(first);
  draft.take(
    message({
      kind: 1,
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
    kind: 9,
    text: { title: "Allow?", request: { type: "permission" } },
    sender: BOT,
    name: 40,
    re: ROOT,
    position: 3,
    ...inRoot,
  });
  const draft = new ThreadDraft(thread);
  draft.take(req, NONE);
  const asked = draft.thread();
  const reply = message({
    kind: 10,
    text: { answer: { type: "permission" } },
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

test("the bot's line that answers the opening prompt is an item, the first sign unless one came before, and takes the hint away", () => {
  const thread = started();
  const hinted = new ThreadDraft(thread);
  hinted.take(
    message({
      kind: 1,
      text: { say: "next", next: "a guess" },
      sender: BOT,
      name: 50,
      position: 3,
      ...inRoot,
    }),
    NONE,
  );
  assert.equal(hinted.thread().hint, "a guess");
  const line = message({
    kind: 1,
    text: { say: "notice", markdown: "word" },
    sender: BOT,
    name: 51,
    re: ROOT,
    position: 4,
  });
  hinted.takeLine(line);
  const after = hinted.thread();
  assert.equal(after.settlement, "no-session");
  assert.equal(after.hint, undefined);
  assert.equal(after.items.at(-1), line);
  assert.equal(after.lastReply, line.time);
  // A sign that came first stays the first.
  const signed = new ThreadDraft(thread);
  signed.take(part("p", 3), NONE);
  signed.takeLine(line);
  assert.equal(signed.thread().settlement, "session");
});

test("a word the app sent is read and not drawn when the bot's line confirms it, and drawn when it refuses or says another value", () => {
  const word = message({
    kind: 2,
    text: { text: "/model opus" },
    sender: ALICE,
    name: 60,
    to: BOT,
    position: 3,
    ...inRoot,
  });
  const line = (name: number, settings: object | undefined, answers: string | undefined) =>
    message({
      kind: 1,
      text: {
        say: "tell",
        markdown: "Model set.",
        ...(settings && { settings }),
        ...(answers && { answers }),
      },
      sender: BOT,
      name,
      position: name,
      ...inRoot,
    });
  const settings = (model: string) => ({ model, effort: "default", mode: "normal", bypass: false });
  const answers = hexOf(ALICE, 32) + hexOf(60, 16);
  const run = (given: Message[]) => {
    const draft = new ThreadDraft(started());
    draft.sentWord(refOf(word), "/model opus");
    for (const m of given) draft.take(m, NONE);
    return draft.thread();
  };
  const drawn = (t: Thread) => t.items.length;
  assert.equal(drawn(run([line(70, settings("opus"), answers)])), 0, "confirmed: read, not drawn");
  assert.equal(
    run([line(70, settings("opus"), answers)]).settings?.choice.model,
    "opus",
    "and what it reports is kept",
  );
  assert.equal(drawn(run([line(70, settings("sonnet"), answers)])), 1, "another value: drawn");
  assert.equal(drawn(run([line(70, undefined, answers)])), 1, "no settings (a refusal): drawn");
  assert.equal(
    drawn(run([line(70, settings("opus"), undefined)])),
    1,
    "no `answers` (an older bot): drawn",
  );
  assert.equal(
    drawn(run([line(70, settings("opus"), hexOf(ALICE, 32) + hexOf(61, 16))])),
    1,
    "a word the app did not send: drawn",
  );
});

test("a turn-end message and a scheduled run's line of the session's bot are named as such, and of nobody else", () => {
  const thread = started();
  const turnEnd = (from: number, say = "turn-end") =>
    message({
      kind: 1,
      text: { say, markdown: "1m" },
      sender: from,
      name: 80,
      position: 3,
      ...inRoot,
    });
  const run = (from: number) =>
    message({
      kind: 1,
      text: { say: "run", at: 1_700_000_000_000 },
      sender: from,
      name: 81,
      position: 4,
      ...inRoot,
    });
  assert.equal(isTurnEnd(thread, turnEnd(BOT)), true);
  assert.equal(isTurnEnd(thread, turnEnd(BOT, "turn-end")), true, "the word a later bot writes");
  assert.equal(isTurnEnd(thread, turnEnd(4, "turn-end")), false);
  assert.equal(isTurnEnd(thread, turnEnd(4)), false);
  assert.equal(isTurnEnd(thread, run(BOT)), false);
  assert.equal(isRunLine(thread, run(BOT)), true);
  assert.equal(isRunLine(thread, run(4)), false);
  // A thread with no bot (a text between people) names none.
  assert.equal(isTurnEnd(newThread("t"), turnEnd(BOT)), false);
});

test("a text between people has no bot, and its thread is idle", () => {
  const hello = message({
    kind: 1,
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
  const answer = message({
    kind: 5,
    text: { markdown: "hello" },
    sender: BOT,
    name: 0xaa,
    re: ROOT,
    position: 4,
    ...inRoot,
  });
  const first = new ThreadDraft(started());
  first.take(part("hel", 3), NONE);
  first.take(answer, NONE);
  const answered = first.thread();
  assert.equal(
    answered.prompts.get(refKey({ device: hexOf(ALICE, 32), name: hexOf(10, 16) })),
    "answered",
  );
  // The same answer delivered a second time: its segments are done with that prompt, and the prompt is `answered`.
  const again = new ThreadDraft(answered);
  again.take(answer, NONE);
  assert.equal(again.thread(), answered, "a redelivered answer is the same thread");
});

test("a verdict taken twice and a word sent twice change nothing the second time", () => {
  const request = message({
    kind: 9,
    text: { title: "Allow?", request: { type: "permission" } },
    sender: BOT,
    name: 40,
    re: ROOT,
    position: 3,
    ...inRoot,
  });
  const handed = message({
    kind: 5,
    text: { markdown: "" },
    sender: BOT,
    name: 42,
    re: [ALICE, 41],
    position: 5,
    ...inRoot,
  });
  const edit = (text: object, name: number) =>
    message({ kind: 11, text, sender: BOT, name, re: [BOT, 40], position: name, ...inRoot });
  const reply = { request: refOf(request), json: "{}" };
  const first = new ThreadDraft(started());
  first.take(request, NONE);
  first.takeVerdict(handed, refOf(handed), reply);
  first.sentWord(refOf(request), "/model opus");
  const once = first.thread();
  assert.equal(once.requests.get(refKey(refOf(request)))?.is, "answered");
  const rewritten = new ThreadDraft(started());
  rewritten.take(request, NONE);
  rewritten.take(edit({ markdown: "rewritten" }, 43), NONE);
  const rewrote = rewritten.thread();
  assert.equal(rewrote.requests.get(refKey(refOf(request)))?.is, "rewritten");
  const same = new ThreadDraft(rewrote);
  same.take(edit({ markdown: "rewritten" }, 44), NONE);
  assert.equal(same.thread(), rewrote, "the same rewrite is the same thread");
  const again = new ThreadDraft(once);
  again.takeVerdict(handed, refOf(handed), reply);
  again.sentWord(refOf(request), "/model opus");
  assert.equal(again.thread(), once, "the same verdict and the same word are the same thread");
});

test("a prompt delivered again, with the name of its answer, changes nothing", () => {
  const root = message({
    kind: 2,
    text: { text: "go" },
    sender: ALICE,
    name: 10,
    to: BOT,
    position: 1,
  });
  assert.ok(root.answerName, "the prompt carries the name of its answer");
  const first = new ThreadDraft(newThread(root.key));
  first.setRoot(root, NONE);
  first.take(root, NONE);
  const once = first.thread();
  assert.deepEqual(once.answered.get(root.answerName), refOf(root));
  const again = new ThreadDraft(once);
  again.take(root, NONE);
  assert.equal(again.thread(), once, "the name is already held for this prompt: the same thread");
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
  draft.take(
    message({
      kind: 1,
      text: { say: "next", next: "a guess" },
      sender: BOT,
      name: 50,
      position: 4,
      ...inRoot,
    }),
    NONE,
  );
  const before = draft.thread();
  const after = new ThreadDraft(before);
  after.take(
    message({
      kind: 1,
      text: { say: "turn-end", markdown: "", done: { durationMs: 4000 } },
      sender: BOT,
      name: 51,
      position: 5,
      time: 1_800_000_000_000,
      ...inRoot,
    }),
    NONE,
  );
  assert.equal(after.thread(), before, "the thread is the same object");
  // Another sender's, a second bot's in the thread among them, draws nothing either.
  const other = new ThreadDraft(before);
  other.take(
    message({
      kind: 1,
      text: { say: "turn-end", markdown: "", done: {} },
      sender: ALICE,
      name: 52,
      position: 6,
      ...inRoot,
    }),
    NONE,
  );
  assert.deepEqual(other.thread().items, before.items);
});
