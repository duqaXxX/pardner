/**
 * Where a result of a thread opens (#110, W3c; the first design 2.5 and U4's rule cr5, ported from `SearchOpeningTests`): the row of the thread's list that holds the hit, found through the
 * rows the list draws, the segment of an answer through the thread's own map of segments, the nearest drawn row before a hit the thread draws no row for, the top of the list for the root, and
 * whether the thread opens in the side column at all (a typed word's answer is drawn under its block in the conversation). Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TOP } from "../../../app/pages/shared/column/reveal.ts";
import type { Opening } from "../../../app/pages/shell/search/results.ts";
import { type ThreadWay, threadWay } from "../../../app/pages/shell/search/thread-place.ts";
import { CHANNEL, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOT, keyOf, type Ref, Session } from "../rows/session.ts";

const ANSWER = 200;

/** The result of the message `ref` that the session wrote last, or at `position`. */
function open(
  s: Session,
  ref: Ref,
  kind: number,
  query: string,
  over: { position?: number; thread?: string; title?: true } = {},
): Opening {
  const position = over.position ?? s.position - 1;
  return {
    serial: 1,
    query,
    result: {
      position,
      key: hexOf(ref[0], 32) + hexOf(ref[1], 16),
      sender: hexOf(ref[0], 32),
      name: hexOf(ref[1], 16),
      channel: hexOf(CHANNEL, 32),
      thread: over.thread ?? keyOf(s.prompt),
      kind,
      time: 1_700_000_000_000 + position,
      snippet: query,
      ...(over.title && { title: true as const }),
    },
  };
}

const way = (s: Session, opening: Opening): ThreadWay | undefined => threadWay(s.channel, opening);
/** The place a session thread gives a result: its row and whether the row is the hit's own. */
function placeOf(s: Session, opening: Opening) {
  const found = way(s, opening);
  assert.equal(found?.is, "session");
  return found.is === "session" ? found.place : undefined;
}

/** An answer in two segments around a call: `alpha beta ` then `gamma delta`, closed by its whole text. */
function twoSegments() {
  const s = new Session();
  s.part(ANSWER, "alpha beta ");
  const first = s.position - 1;
  s.call("Bash: ls");
  s.part(ANSWER, "gamma delta");
  const second = s.position - 1;
  const whole = s.put(
    5,
    BOT,
    { markdown: "alpha beta gamma delta" },
    { re: s.prompt, inThread: true, name: ANSWER },
  );
  return { s, first, second, whole };
}

test("a reply of the thread opens at its own row, which is the hit's", () => {
  const s = new Session();
  const reply = s.typed("a second question");
  assert.deepEqual(placeOf(s, open(s, reply, 2, "question")), {
    row: `m${s.position - 1}`,
    exact: true,
  });
});

test("a request opens at its own row", () => {
  const s = new Session();
  const request = s.put(9, BOT, { title: "Allow?", request: {} }, { inThread: true });
  assert.deepEqual(placeOf(s, open(s, request, 9, "allow")), {
    row: `m${s.position - 1}`,
    exact: true,
  });
});

test("an answer with no parts opens at its segment", () => {
  const s = new Session();
  const whole = s.put(5, BOT, { markdown: "all done" }, { re: s.prompt, inThread: true });
  assert.deepEqual(placeOf(s, open(s, whole, 5, "done")), {
    row: `a${s.position - 1}`,
    exact: true,
  });
});

test("a kind 5 hit opens at the segment that holds the match, and at the answer's first when no segment does", () => {
  const { s, first, second, whole } = twoSegments();
  const hit = (query: string) => placeOf(s, open(s, whole, 5, query));
  assert.deepEqual(hit("gamma"), { row: `a${second}`, exact: true });
  assert.deepEqual(hit("alpha"), { row: `a${first}`, exact: true });
  assert.deepEqual(hit("beta gamma"), { row: `a${first}`, exact: true });
  assert.deepEqual(hit("GAMMA"), { row: `a${second}`, exact: true }, "the match ignores case");
});

test("a kind 4 part opens at the segment that holds it, also one that merged into the segment before", () => {
  const s = new Session();
  s.part(ANSWER, "alpha ");
  const partOne = s.position - 1;
  const first = partOne;
  s.part(ANSWER, "beta ");
  const partTwo = s.position - 1;
  s.call("Bash: ls");
  s.part(ANSWER, "gamma");
  const partThree = s.position - 1;
  s.part(ANSWER, " delta");
  const partFour = s.position - 1;
  assert.equal(
    s.thread.items.filter((item) => item.item === "answer").length,
    2,
    "the two first parts are one segment",
  );
  assert.deepEqual(placeOf(s, open(s, [BOT, partOne], 4, "alpha", { position: partOne })), {
    row: `a${first}`,
    exact: true,
  });
  assert.deepEqual(placeOf(s, open(s, [BOT, partTwo], 4, "beta", { position: partTwo })), {
    row: `a${first}`,
    exact: true,
  });
  assert.deepEqual(placeOf(s, open(s, [BOT, partThree], 4, "gamma", { position: partThree })), {
    row: `a${partThree}`,
    exact: true,
  });
  // A part that merged into a later segment opens at that one, not at the answer's first.
  assert.deepEqual(placeOf(s, open(s, [BOT, partFour], 4, "delta", { position: partFour })), {
    row: `a${partThree}`,
    exact: true,
  });
});

test("a part opens only the segments of its own answer (U4 cr5)", () => {
  const s = new Session();
  s.part(ANSWER, "alpha one ");
  const firstOfA = s.position - 1;
  s.part(ANSWER + 1, "alpha two ");
  const ofB = s.position - 1;
  s.part(ANSWER, "alpha three");
  const secondOfA = s.position - 1;
  const wholeA = s.put(
    5,
    BOT,
    { markdown: "alpha one alpha three" },
    { re: s.prompt, inThread: true, name: ANSWER },
  );
  const wholeB = s.put(
    5,
    BOT,
    { markdown: "alpha two" },
    { re: s.prompt, inThread: true, name: ANSWER + 1 },
  );
  assert.equal(s.thread.segments.get(keyOf([BOT, ANSWER]))?.length, 2);
  assert.deepEqual(placeOf(s, open(s, [BOT, secondOfA], 4, "alpha", { position: secondOfA })), {
    row: `a${secondOfA}`,
    exact: true,
  });
  assert.deepEqual(placeOf(s, open(s, wholeB, 5, "alpha")), { row: `a${ofB}`, exact: true });
  // "two" is in answer B alone: A's own first segment opens, never the one that holds the words.
  assert.deepEqual(placeOf(s, open(s, wholeA, 5, "two")), { row: `a${firstOfA}`, exact: true });
});

test("a call opens at its row, and one folded with others at the fold's, which holds it", () => {
  const s = new Session();
  s.line("Agent(look)", { status: "in_progress", task: true, agent: "look at the tests" });
  const task = s.position - 1;
  s.call("Bash: ls");
  const firstCall = s.position - 1;
  s.call("Bash: pwd");
  const secondCall = s.position - 1;
  assert.deepEqual(placeOf(s, open(s, [BOT, task], 1, "look", { position: task })), {
    row: `l${task}`,
    exact: true,
  });
  assert.deepEqual(placeOf(s, open(s, [BOT, secondCall], 1, "pwd", { position: secondCall })), {
    row: `f${firstCall}`,
    exact: true,
    unfold: `l${secondCall}`,
  });
});

test("a call folded with others names its own row as the fold to open, the fold's first call included; a call not in a fold names none", () => {
  const s = new Session();
  s.line("Agent(look)", { status: "in_progress", task: true, agent: "look at the tests" });
  const task = s.position - 1;
  s.call("Bash: ls");
  const firstCall = s.position - 1;
  s.call("Bash: grep needleword src");
  const secondCall = s.position - 1;
  s.typed("next question");
  const hit = (call: number, query: string) =>
    placeOf(s, open(s, [BOT, call], 1, query, { position: call }));
  assert.deepEqual(hit(secondCall, "needleword"), {
    row: `f${firstCall}`,
    exact: true,
    unfold: `l${secondCall}`,
  });
  assert.deepEqual(hit(firstCall, "ls"), {
    row: `f${firstCall}`,
    exact: true,
    unfold: `l${firstCall}`,
  });
  assert.equal(hit(task, "look")?.unfold, undefined);
});

test("a word of a step's output opens the fold at that step's row", () => {
  const s = new Session();
  s.call("Bash: ls");
  const first = s.position - 1;
  s.step("Message from alpha", "message", ["Received {n} message", "Received {n} messages"], {
    message: true,
    output: "the needleword",
  });
  const step = s.position - 1;
  assert.deepEqual(placeOf(s, open(s, [BOT, step], 1, "needleword", { position: step })), {
    row: `f${first}`,
    exact: true,
    unfold: `l${step}`,
  });
});

test("a hit the thread draws no row for opens at the nearest drawn row before it, not the hit's own", () => {
  const s = new Session();
  const reply = s.typed("a second question");
  const at = s.position - 1;
  s.say("turn-end", "4s");
  const footer = s.position - 1;
  s.typed("a third question");
  assert.deepEqual(placeOf(s, open(s, reply, 1, "4s", { position: footer })), {
    row: `m${at}`,
    exact: false,
  });
});

test("a hit before every row, or just after the root, brings the list to its top", () => {
  const s = new Session();
  s.say("turn-end", "4s");
  const footer = s.position - 1;
  s.typed("a second question");
  assert.deepEqual(placeOf(s, open(s, [BOT, footer], 1, "4s", { position: footer })), {
    row: TOP,
    exact: false,
  });
  assert.deepEqual(placeOf(s, open(s, [BOT, 1], 1, "x", { position: 0 })), {
    row: TOP,
    exact: false,
  });
  const root = 1;
  assert.deepEqual(placeOf(s, open(s, s.prompt, 2, "go", { position: root })), {
    row: TOP,
    exact: false,
  });
});

test("a thread whose root is not held opens at the first row after a hit before every row, and a thread with no row has no place", () => {
  const s = new Session();
  const lone: Ref = [ALICE, 90];
  s.put(2, ALICE, { text: "a reply" }, { to: BOT, thread: lone, name: 91 });
  const reply = s.position - 1;
  const key = keyOf(lone);
  assert.deepEqual(placeOf(s, open(s, [ALICE, 91], 1, "x", { position: reply - 1, thread: key })), {
    row: `m${reply}`,
    exact: false,
  });
  // An empty answer draws nothing, and its thread has no root held.
  const bare: Ref = [ALICE, 80];
  s.put(5, BOT, { markdown: "" }, { re: bare, thread: bare, name: 81 });
  const empty = open(s, [BOT, 81], 5, "x", { thread: keyOf(bare) });
  assert.deepEqual(way(s, empty), { is: "session", place: undefined });
});

test("a title hit opens the thread from its start, whatever rows come after the title message", () => {
  const s = new Session();
  s.typed("a second question");
  s.say("title", "A name");
  const title = s.position - 1;
  s.typed("a third question");
  // The title message is drawn as no row: without the mark the nearest row before it is the second question.
  assert.deepEqual(placeOf(s, open(s, [BOT, title], 1, "name", { position: title })), {
    row: `m${title - 1}`,
    exact: false,
  });
  assert.deepEqual(placeOf(s, open(s, [BOT, title], 1, "name", { position: title, title: true })), {
    row: TOP,
    exact: false,
  });
});

test("a typed word opens in the conversation, at the position of its prompt", () => {
  const s = new Session();
  const word = s.word("/help");
  const root = s.position - 2;
  const found = way(s, open(s, word, 1, "help", { thread: keyOf(word) }));
  assert.deepEqual(found, { is: "word", position: root });
});

test("a thread the reading does not hold, or a channel it does not hold, has no way", () => {
  const s = new Session();
  const reply = s.typed("a second question");
  assert.equal(way(s, open(s, reply, 2, "question", { thread: keyOf([ALICE, 250]) })), undefined);
  assert.equal(threadWay(undefined, open(s, reply, 2, "question")), undefined);
});

test("the root of a thread is a hit of the channel and carries no thread", () => {
  // A prompt that opens a thread has no `thread` header, so a search finds it as a message of the timeline: the channel's opening takes it (W3b).
  const s = new Session();
  assert.equal(s.channel.messages.find((m) => m.position === 1)?.thread, undefined);
  assert.ok(s.channel.timeline.includes(1));
});
