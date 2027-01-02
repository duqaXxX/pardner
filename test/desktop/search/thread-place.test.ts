/**
 * Where a result of a thread opens (#110, W3c; the first design 2.5 and U4's rule cr5, ported from `SearchOpeningTests`): the row of the thread's list that holds the hit, found through the
 * rows the list draws, the segment of an answer through the thread's own map of segments, the nearest drawn row before a hit the thread draws no row for, the top of the list for the root, and
 * whether the thread opens in the side column at all (a typed word's answer is drawn under its block in the conversation). Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TOP } from "../../../app/pages/shared/column/reveal.ts";
import { threadPlace } from "../../../app/pages/shared/rows/thread-place.ts";
import { buildRows } from "../../../app/pages/shared/rows/thread-rows.ts";
import type { Opening } from "../../../app/pages/shell/search/results.ts";
import { type ThreadWay, threadWay } from "../../../app/pages/shell/search/thread-way.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { CHANNEL, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOT, keyOf, type Ref, Session } from "../rows/session.ts";

/** The result of the message `ref` that the session wrote last, or at `position`. */
function open(
  s: Session,
  ref: Ref,
  row: RowName,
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
      row,
      time: 1_700_000_000_000 + position,
      snippet: query,
      ...(over.title && { title: true as const }),
    },
  };
}

const way = (s: Session, opening: Opening): ThreadWay | undefined => threadWay(s.channel, opening);
/** The place the list of a session's thread gives a result: its row and whether the row is the hit's own. `open` are the folds it has open. */
function placeOf(s: Session, opening: Opening, open?: ReadonlySet<string>) {
  assert.deepEqual(way(s, opening), { is: "session" });
  const { thread: key = "", position } = opening.result;
  const thread = s.channel.threads.get(key);
  assert.ok(thread);
  const rows = buildRows(
    thread,
    () => false,
    () => false,
    true,
    open,
  );
  return threadPlace(s.channel, thread, rows, position, opening.query);
}

/** A reply in two segments around a call: `alpha beta ` then `gamma delta`, closed by its whole text. */
function twoSegments() {
  const s = new Session();
  s.put("piece", BOT, { at: 0, markdown: "alpha beta " }, { re: s.turn, inThread: true });
  const first = s.position - 1;
  s.put(
    "line",
    BOT,
    { at: 1, title: "Bash: ls", status: "complete" },
    { re: s.turn, inThread: true },
  );
  s.put("piece", BOT, { at: 1, markdown: "gamma delta" }, { re: s.turn, inThread: true });
  const second = s.position - 1;
  const whole = s.put(
    "closing",
    BOT,
    { texts: ["alpha beta ", "gamma delta"] },
    { re: s.turn, inThread: true },
  );
  return { s, first, second, whole };
}

test("a reply of the thread opens at its own row, which is the hit's", () => {
  const s = new Session();
  const reply = s.typed("a second question");
  assert.deepEqual(placeOf(s, open(s, reply, "prompt", "question")), {
    row: `m${s.position - 1}`,
    exact: true,
  });
});

test("a request opens at its own row", () => {
  const s = new Session();
  const request = s.put(
    "request",
    BOT,
    { at: 0, title: "Allow?", request: {} },
    { re: s.turn, inThread: true },
  );
  assert.deepEqual(placeOf(s, open(s, request, "request", "allow")), {
    row: `m${s.position - 1}`,
    exact: true,
  });
});

test("a reply with no pieces opens at its segment", () => {
  const s = new Session();
  const whole = s.put("closing", BOT, { texts: ["all done"] }, { re: s.turn, inThread: true });
  assert.deepEqual(placeOf(s, open(s, whole, "closing", "done")), {
    row: `a${s.position - 1}`,
    exact: true,
  });
});

test("a reply's hit opens at the segment that holds the match, and at the reply's first when no segment does", () => {
  const { s, first, second, whole } = twoSegments();
  const hit = (query: string) => placeOf(s, open(s, whole, "closing", query));
  assert.deepEqual(hit("gamma"), { row: `a${second}`, exact: true });
  assert.deepEqual(hit("alpha"), { row: `a${first}`, exact: true });
  assert.deepEqual(hit("beta gamma"), { row: `a${first}`, exact: true });
  assert.deepEqual(hit("GAMMA"), { row: `a${second}`, exact: true }, "the match ignores case");
});

test("a reply's hit takes the segments of its own turn alone (U4 cr5)", () => {
  const s = new Session();
  const piece = (turn: Ref, at: number, markdown: string) =>
    s.put("piece", BOT, { at, markdown }, { re: turn, inThread: true });
  const closing = (turn: Ref, texts: string[]) =>
    s.put("closing", BOT, { texts }, { re: turn, inThread: true });
  const other = s.put("started", BOT, {}, { re: s.prompt, inThread: true });
  piece(s.turn, 0, "alpha one ");
  const firstOfA = s.position - 1;
  piece(other, 0, "alpha two ");
  const ofB = s.position - 1;
  const wholeA = closing(s.turn, ["alpha one "]);
  const wholeB = closing(other, ["alpha two "]);
  assert.deepEqual(placeOf(s, open(s, wholeB, "closing", "alpha")), {
    row: `a${ofB}`,
    exact: true,
  });
  // "two" is in reply B alone: A's own first segment opens, never the one that holds the words.
  assert.deepEqual(placeOf(s, open(s, wholeA, "closing", "two", { position: s.position - 2 })), {
    row: `a${firstOfA}`,
    exact: true,
  });
});

test("a call opens at its row, and one folded with others at the fold's, which holds it", () => {
  const s = new Session();
  s.line("Agent(look)", { status: "in_progress", task: true, agent: "look at the tests" });
  const task = s.position - 1;
  s.call("Bash: ls");
  const firstCall = s.position - 1;
  s.call("Bash: pwd");
  const secondCall = s.position - 1;
  assert.deepEqual(placeOf(s, open(s, [BOT, task], "line", "look", { position: task })), {
    row: `l${task}`,
    exact: true,
  });
  assert.deepEqual(
    placeOf(s, open(s, [BOT, secondCall], "line", "pwd", { position: secondCall })),
    {
      row: `f${firstCall}`,
      exact: true,
      unfold: `l${secondCall}`,
    },
  );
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
    placeOf(s, open(s, [BOT, call], "line", query, { position: call }));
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

test("a call of a fold that is open already is found as before it opened", () => {
  const s = new Session();
  s.call("Bash: ls");
  const first = s.position - 1;
  s.call("Bash: pwd");
  const second = s.position - 1;
  const hit = open(s, [BOT, second], "line", "pwd", { position: second });
  const place = { row: `f${first}`, exact: true, unfold: `l${second}` };
  assert.deepEqual(placeOf(s, hit), place);
  assert.deepEqual(placeOf(s, hit, new Set([`l${first}`])), place);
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
  assert.deepEqual(placeOf(s, open(s, [BOT, step], "line", "needleword", { position: step })), {
    row: `f${first}`,
    exact: true,
    unfold: `l${step}`,
  });
});

test("a hit the thread draws no row for opens at the nearest drawn row before it, not the hit's own", () => {
  const s = new Session();
  const reply = s.typed("a second question");
  const at = s.position - 1;
  s.turnEnd("4s");
  const footer = s.position - 1;
  s.typed("a third question");
  assert.deepEqual(placeOf(s, open(s, reply, "text", "4s", { position: footer })), {
    row: `m${at}`,
    exact: false,
  });
});

test("a hit before every row, or just after the root, brings the list to its top", () => {
  const s = new Session();
  s.turnEnd("4s");
  const footer = s.position - 1;
  s.typed("a second question");
  assert.deepEqual(placeOf(s, open(s, [BOT, footer], "text", "4s", { position: footer })), {
    row: TOP,
    exact: false,
  });
  assert.deepEqual(placeOf(s, open(s, [BOT, 1], "text", "x", { position: 0 })), {
    row: TOP,
    exact: false,
  });
  const root = 1;
  assert.deepEqual(placeOf(s, open(s, s.prompt, "prompt", "go", { position: root })), {
    row: TOP,
    exact: false,
  });
});

test("a thread whose root is not held opens at the first row after a hit before every row, and a thread with no row has no place", () => {
  const s = new Session();
  const lone: Ref = [ALICE, 90];
  s.put("prompt", ALICE, { text: "a reply" }, { to: BOT, thread: lone, name: 91 });
  const reply = s.position - 1;
  const key = keyOf(lone);
  assert.deepEqual(
    placeOf(s, open(s, [ALICE, 91], "prompt", "x", { position: reply - 1, thread: key })),
    {
      row: `m${reply}`,
      exact: false,
    },
  );
  // An empty answer draws nothing, and its thread has no root held.
  const bare: Ref = [ALICE, 80];
  s.put("closing", BOT, { texts: [""] }, { re: [BOT, 80], thread: bare, name: 81 });
  const empty = open(s, [BOT, 81], "closing", "x", { thread: keyOf(bare) });
  assert.equal(placeOf(s, empty), undefined);
});

test("a typed word opens in the conversation, at the position of its prompt", () => {
  const s = new Session();
  const word = s.word("/help");
  const root = s.position - 3;
  const found = way(s, open(s, word, "prompt", "help", { thread: keyOf(word) }));
  assert.deepEqual(found, { is: "word", position: root });
});

test("a thread the reading does not hold, or a channel it does not hold, has no way", () => {
  const s = new Session();
  const reply = s.typed("a second question");
  assert.equal(
    way(s, open(s, reply, "prompt", "question", { thread: keyOf([ALICE, 250]) })),
    undefined,
  );
  assert.equal(threadWay(undefined, open(s, reply, "prompt", "question")), undefined);
});

test("the root of a thread is a hit of the channel and carries no thread", () => {
  // A prompt that opens a thread has no `thread` header, so a search finds it as a message of the timeline: the channel's opening takes it (W3b).
  const s = new Session();
  assert.equal(s.channel.messages.find((m) => m.position === 1)?.thread, undefined);
  assert.ok(s.channel.timeline.includes(1));
});

test("a hit on a text no piece came for opens at that text, and a call's hit at the call", () => {
  const s = new Session();
  const call = s.put(
    "line",
    BOT,
    { at: 1, title: "Bash: needle", status: "in_progress" },
    { re: s.turn, inThread: true },
  );
  const whole = s.put(
    "closing",
    BOT,
    { texts: ["alpha first", "gamma last"] },
    { re: s.turn, inThread: true },
  );
  const drawn = (opening: Opening) => {
    const content = s.rows.find((row) => row.id === placeOf(s, opening)?.row)?.content;
    if (content?.is === "segment") return content.answer.markdown;
    return content?.is === "line" ? content.line.fields.title : content?.is;
  };
  assert.equal(drawn(open(s, whole, "closing", "alpha")), "alpha first");
  assert.equal(drawn(open(s, whole, "closing", "gamma")), "gamma last");
  assert.equal(drawn(open(s, call, "line", "needle", { position: call[1] })), "Bash: needle");
});

test("every row of a reply read from its closing message alone has an id of its own", () => {
  for (const pieces of [[], [1]]) {
    const s = new Session();
    for (const at of pieces)
      s.put("piece", BOT, { at, markdown: "two" }, { re: s.turn, inThread: true });
    s.put("closing", BOT, { texts: ["one", "two"] }, { re: s.turn, inThread: true });
    const ids = s.rows.map((row) => row.id);
    assert.equal(new Set(ids).size, ids.length, ids.join());
  }
});
