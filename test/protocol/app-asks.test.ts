/** The asks of a thread asked whole (local copy design 7) where a wire cannot bring the link: a lot the reading no longer takes, a record gone. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Asks } from "../../src/protocol/app-asks.ts";
import type { AppEffect } from "../../src/protocol/app-link-types.ts";
import type { MessageHeader } from "../../src/protocol/messages.ts";

/** Asks over a reading played by the test: `takes` is what the next `get`s answer, `positions` what the thread has. */
function asks() {
  const t = {
    takes: [] as ("ok" | "busy" | "bad-input")[],
    positions: undefined as number[] | undefined,
    of: new Map<string, number[]>(), // those of a thread that has its own
    sent: [] as number[][],
    gets: [] as number[][], // the positions of each `get` taken
    threads: [] as (readonly string[] | undefined)[], // and the threads it is of
    gave: [] as string[],
    told: [] as string[][], // the threads given when a quiet batch told each view
    refused: [] as (number | string)[], // positions asked by themselves, and keys of threads
    held: new Set<number>(), // positions held for the thread "k"
    gone: new Set<number>(), // positions whose header went
    answers: new Map<number, (code: number | "unanswered") => void>(),
  };
  let request = 0;
  const a = new Asks({
    get: (positions, _now, threads) => {
      const taken = t.takes.shift() ?? "ok";
      if (taken !== "ok") return taken;
      t.gets.push([...positions]);
      t.threads.push(threads);
      return { request: ++request, effects: [] };
    },
    onAnswer: (r, undo) => void t.answers.set(r, undo),
    note: () => {},
    advance: () => {},
    gave: (key) => void t.gave.push(key),
    tells: () => {
      t.told.push([...t.gave]);
      return [];
    },
    given: () => false,
    refused: (p) => void t.refused.push(...p),
    refusedThread: (key) => void t.refused.push(key),
    positionsOf: (key) => {
      const positions = t.of.get(key) ?? t.positions;
      if (positions) t.sent.push(positions);
      return positions;
    },
    itemsOf: (key) => (t.of.get(key) ?? t.positions)?.length,
    heldFor: (p) => (t.held.has(p) ? "k" : undefined),
    listed: (p) => !t.gone.has(p),
  });
  const send = (background = false) => a.send(0, background, a.flying, []);
  return { ...t, t, a, send };
}

const upFrom = (first: number, count: number) => Array.from({ length: count }, (_, i) => first + i);
const many = upFrom(0, 300);

test("a lot not sent when its fetch went with the connection has the thread asked again, and refuses nothing", () => {
  const { t, a, send } = asks();
  t.positions = many;
  t.takes = ["ok", "busy"];
  a.askThread("k");
  send();
  t.answers.get(1)?.(0);
  t.takes = ["bad-input"];
  send();
  assert.equal(t.sent.length, 2, "the positions are taken again");
  assert.equal(a.flying, 2);
  assert.deepEqual([t.gave, t.refused], [[], []]);
  // A connection's loss is no refusal: the relay's first one still has the thread asked once more.
  t.answers.get(2)?.(1);
  t.answers.get(3)?.(1);
  send();
  assert.equal(t.sent.length, 3);
  assert.deepEqual(t.refused, []);
});

for (const [what, gone, asked, answered] of [
  ["one", [2], [[1, 3]], true],
  ["every one, which is no refusal", [1, 2, 3], [], true],
  ["none, which is one", [], [], false],
] as const)
  test(`a list that is not taken goes without what the reading lost the header of: ${what}`, () => {
    const { t, a, send } = asks();
    let done: boolean | undefined;
    a.ask([1, 2, 3], false, (whole) => {
      done = whole;
    });
    for (const p of gone) t.gone.add(p);
    t.takes = ["bad-input"];
    send();
    assert.deepEqual(t.gets, asked);
    for (const answer of t.answers.values()) answer(0);
    assert.equal(done, answered);
    assert.deepEqual(t.refused, answered ? [] : [1, 2, 3]);
    assert.equal(
      [1, 2, 3].some((p) => a.holds(p)),
      false,
    );
  });

test("a refused get ends the fetch with the lots not sent, and the thread is asked once more", () => {
  const { t, a, send } = asks();
  t.positions = many;
  t.takes = ["ok", "busy"];
  a.askThread("k");
  send();
  t.answers.get(1)?.(1);
  send();
  assert.equal(t.sent.length, 2);
  assert.equal(a.flying, 2);
  t.answers.get(2)?.(1);
  t.answers.get(3)?.(1);
  send();
  assert.equal(a.flying, 0);
  assert.deepEqual(t.refused, ["k"]);
  assert.deepEqual(t.gave, []);
});

test("a thread is given once its last get is answered, asked once however many ask for it, and one with no record ends at once", () => {
  const { t, a, send } = asks();
  t.positions = many;
  const done: [string, boolean][] = [];
  const ending = (by: string) => ({ done: (answered: boolean) => void done.push([by, answered]) });
  a.askThread("k", ending("first"));
  a.askThread("k", ending("second"));
  send();
  assert.equal(a.flying, 2, "asked once");
  t.answers.get(1)?.(0);
  assert.deepEqual([t.gave, done, a.asking("k")], [[], [], true]);
  t.answers.get(2)?.(0);
  assert.deepEqual(t.gave, ["k"]);
  assert.deepEqual(done, [
    ["first", true],
    ["second", true],
  ]);
  t.positions = [];
  a.askThread("gone", ending("gone"));
  send();
  assert.deepEqual([a.flying, a.asking("gone"), done.length], [0, false, 3]);
});

test("a position the background asks that is held for a thread has the thread sent in the same pass, and waits for it", () => {
  const { t, a, send } = asks();
  t.positions = [1, 2];
  t.held.add(2);
  let done: boolean | undefined;
  a.askLots([[2, 5]], (answered) => {
    done = answered;
  });
  send(true);
  assert.deepEqual(t.sent, [[1, 2]]);
  assert.equal(a.flying, 2, "5 alone, and the thread");
  for (const answer of t.answers.values()) answer(0);
  t.held.clear();
  send(true);
  t.answers.get(3)?.(0);
  assert.equal(done, true);
});

test("a list that waits for the second thread of a get ends once that is given too", () => {
  const { t, a, send } = asks();
  t.of.set("other", [5, 6]).set("k", [1, 2]);
  t.held.add(2);
  a.askThread("other");
  a.askThread("k");
  a.askLots([[2]], () => {}, true);
  send(true);
  assert.deepEqual(t.threads, [["other", "k"]]);
  const view = { do: "names", names: [] } as unknown as AppEffect;
  assert.ok(a.hear(2, undefined, {} as MessageHeader, [view]), "it came live meanwhile");
  t.answers.get(1)?.(0);
  assert.deepEqual(t.told, [["other", "k"]]);
});

test("a thread asked for the copy alone is the screens' too once it has more than when it was asked", () => {
  const { t, a } = asks();
  t.of.set("k", [1, 2]);
  a.askThread("k", { quiet: true });
  assert.equal(a.quiet("k"), true);
  t.of.set("k", [1, 2, 3]);
  assert.equal(a.quiet("k"), false);
});

test("what was queued before its thread was listed waits for it, and is not asked by itself", () => {
  const { t, a, send } = asks();
  t.positions = [1, 2];
  a.ask([1, 5], false); // owed since before the rest that lists the thread
  a.askThread("k");
  t.held.add(1); // the reading's word from that rest on
  send();
  assert.deepEqual(t.gets, [[5], [1, 2]]);
});

test("what a fetch gave of an ask the window never let out is answered with it, and not asked by itself", () => {
  const { t, a, send } = asks();
  t.positions = Array.from({ length: 1000 }, (_, i) => i); // four lots fill the window
  a.askThread("k");
  let done: boolean | undefined;
  a.askAll([1, 5000], (answered) => {
    done = answered;
  });
  send();
  assert.equal(a.flying, 4);
  for (const answer of [...t.answers.values()]) answer(0);
  send();
  assert.deepEqual(t.gets.slice(4), [[5000]]);
  t.answers.get(5)?.(0);
  assert.equal(done, true);
});

test("a thread lost with its connection keeps its place: it goes again before one the window never let out", () => {
  const { t, a, send } = asks();
  const keys = ["a", "b", "c", "d", "e"];
  for (const [i, key] of keys.entries()) t.of.set(key, upFrom(1000 * i, 256));
  for (const key of keys) a.askThread(key);
  send();
  assert.equal(a.flying, 4);
  const answerAll = (code: 0 | "unanswered") => {
    const flying = [...t.answers.values()];
    t.answers.clear();
    for (const answer of flying) answer(code);
    send();
  };
  answerAll("unanswered");
  answerAll(0);
  assert.deepEqual(t.gave, ["a", "b", "c", "d"]);
  answerAll(0);
  assert.deepEqual(t.gave, keys);
});

test("a refusal is kept when a later lot of the same fetch is lost", () => {
  const { t, a, send } = asks();
  t.positions = many;
  const fetch = (first: number) => {
    send();
    t.answers.get(first)?.(1);
    t.answers.get(first + 1)?.("unanswered");
  };
  a.askThread("k");
  fetch(1);
  fetch(3);
  send();
  assert.equal(a.flying, 0, "asked once more, and no third time");
  assert.deepEqual(t.refused, ["k"]);
});

test("threads share a get in the order they were asked, 256 positions each but the last, and one cut by it ends with its last part", () => {
  const { t, a, send } = asks();
  t.of.set("a", upFrom(1000, 200));
  t.of.set("b", upFrom(0, 200));
  t.of.set("c", upFrom(2000, 10));
  for (const key of ["a", "b", "c"]) a.askThread(key);
  send();
  assert.deepEqual(t.gets, [
    [...upFrom(0, 56), ...upFrom(1000, 200)],
    [...upFrom(56, 144), ...upFrom(2000, 10)],
  ]);
  assert.deepEqual(t.threads, [
    ["a", "b"],
    ["b", "c"],
  ]);
  t.answers.get(1)?.(0);
  assert.deepEqual(t.gave, ["a"]);
  t.answers.get(2)?.(0);
  assert.deepEqual(t.gave, ["a", "b", "c"]);
});

test("a get of several threads is refused or lost for each of them, and each goes again in its place", () => {
  const { t, a, send } = asks();
  t.of.set("a", [5]);
  t.of.set("b", [3]);
  a.askThread("a");
  a.askThread("b");
  for (const code of ["unanswered", 1, 1] as const) {
    send();
    assert.equal(a.flying, 1);
    assert.deepEqual(t.gets.at(-1), [3, 5]);
    [...t.answers.values()].at(-1)?.(code);
  }
  send();
  assert.equal(a.flying, 0);
  assert.deepEqual([t.gave, t.refused], [[], ["a", "b"]]);
});

test("a thread cut in two by a get the link was too busy for is asked whole again when its fetch went, once", () => {
  const { t, a, send } = asks();
  t.positions = many;
  t.takes = ["busy"];
  a.askThread("k");
  send();
  t.takes = ["bad-input"];
  send();
  assert.equal(t.sent.length, 2);
  assert.deepEqual(t.gets, [many.slice(0, 256), many.slice(256)]);
  for (const answer of [...t.answers.values()]) answer(0);
  assert.deepEqual([t.gave, a.asking("k")], [["k"], false]);
});

test("a thread in the background shares no get of one something waits for, and goes after it", () => {
  const { t, a, send } = asks();
  for (const [key, position] of [
    ["old", 1],
    ["page", 2],
  ] as const)
    t.of.set(key, [position]);
  a.askThread("old", { background: true });
  a.askThread("page");
  send();
  assert.deepEqual(t.gets, [[2]]);
  send(true);
  assert.deepEqual(t.gets, [[2], [1]]);
});

test("a search asks before the rest of the background also a thread that waits there, cut by a get or not, its own in the order it wants them", () => {
  const { t, a, send } = asks();
  const keys = ["a", "b", "c", "d", "cut", "e", "f", "g"];
  for (const [i, key] of keys.entries()) t.of.set(key, upFrom(1000 * i, key === "cut" ? 300 : 256));
  for (const key of keys.slice(0, 7)) a.askThread(key, { background: true });
  send(true);
  assert.equal(a.flying, 4);
  const next = (answered: number) => {
    t.answers.get(answered)?.(0);
    send(true);
    return t.threads.at(-1);
  };
  assert.deepEqual(next(1), ["cut"], "its first get, the rest left in the queue");
  for (const key of ["g", "f", "cut"]) a.askThread(key, { ahead: true });
  assert.deepEqual(next(2), ["g"], "one not asked yet");
  assert.deepEqual(next(3), ["f"], "one that waited behind another");
  assert.deepEqual(next(4), ["cut", "e"], "what was left of one");
  assert.deepEqual(next(5), ["e"]);
});

test("a thread the screens wait for keeps its place when a search asks it too", () => {
  const { t, a, send } = asks();
  for (const [i, key] of ["page", "other"].entries()) t.of.set(key, upFrom(1000 * i, 256));
  a.askThread("page");
  a.askThread("other", { ahead: true });
  a.askThread("page", { ahead: true });
  send(true);
  assert.deepEqual(t.threads, [["page"], ["other"]]);
});
