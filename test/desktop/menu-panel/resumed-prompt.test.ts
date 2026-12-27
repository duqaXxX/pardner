/**
 * Work a restart cut and the bot took up again (#632): it ends with the bot's ordinary answer to the
 * prompt the restart cut, and the app reads it as any answered prompt.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NOTHING_SEEN } from "../../../app/pages/menu-panel/model/checks.ts";
import { changes, type Held, newest } from "../../../app/pages/menu-panel/model/plan.ts";
import { BOT, Deck, ONE, type Ref } from "../requests/deck.ts";

/** The app reading after each step: the prompts whose work it says is done since the last reading. */
function passes(deck: Deck): () => string[] {
  let old = deck.reading;
  let held: Held = new Map();
  return () => {
    const heads = new Map(
      [...old.channels].map(([id, c]) => [id, c.messages.at(-1)?.position ?? 0]),
    );
    const known = { seen: newest(old), heads, raised: new Set<string>(), again: new Set<string>() };
    const found = changes(old, deck.reading, {
      ...known,
      held,
      checks: NOTHING_SEEN,
      stated: true,
    });
    old = deck.reading;
    held = found.held;
    return found.changes.flatMap((c) =>
      c.is === "done" && c.prompt.body.is === "prompt" ? [c.prompt.body.text] : [],
    );
  };
}

const end = (deck: Deck, root: Ref, seconds: number) =>
  deck.send(1, ONE, BOT, { say: "turn-end", markdown: "2s" }, seconds, { thread: root });
const say = (deck: Deck, root: Ref, seconds: number) =>
  deck.send(1, ONE, BOT, { say: "say", markdown: "going on" }, seconds, { thread: root });
const states = (deck: Deck, root: Ref) => [...deck.thread(root, ONE).prompts.values()];

/** A thread whose one prompt runs, and the app that has read it. */
function running(text: string) {
  const deck = new Deck();
  const root = deck.prompt(text, ONE, 1);
  deck.start(root, ONE, 2);
  const pass = passes(deck);
  pass();
  return { deck, root, pass };
}

for (const [order, done] of [
  ["answer, end, idle", ["publish"]],
  ["answer, idle, end", ["publish"]],
  // Why the bot queues the answers before the end of work.
  ["end, answer, idle", []],
] as const)
  test(`one cut prompt, the app reading after each message: ${order}`, () => {
    const { deck, root, pass } = running("publish");
    deck.cut(root, ONE, 3);
    const found = [...pass()];
    deck.working([root], ONE, 4);
    found.push(...pass());
    assert.equal(deck.thread(root, ONE).aside, true);
    say(deck, root, 5);
    found.push(...pass());
    assert.deepEqual([...found], []); // a copy: the assertion would narrow the list to empty
    const steps = {
      answer: (seconds: number) => deck.answer(root, root, ONE, seconds, ""),
      end: (seconds: number) => end(deck, root, seconds),
      idle: (seconds: number) => deck.working([], ONE, seconds),
    };
    for (const [index, step] of order.split(", ").entries()) {
      steps[step as keyof typeof steps](6 + index);
      found.push(...pass());
    }
    assert.deepEqual(
      { found, states: states(deck, root) },
      { found: [...done], states: ["answered"] },
    );
  });

test("two prompts in the cut turn, both answered: one Work done", () => {
  const deck = new Deck();
  const root = deck.prompt("publish", ONE, 1);
  deck.start(root, ONE, 2);
  const second = deck.prompt("and tag it", ONE, 3, root);
  deck.start(second, ONE, 4);
  const pass = passes(deck);
  pass();
  deck.cut(root, ONE, 5);
  deck.cut(second, ONE, 5);
  deck.working([root], ONE, 6);
  const mid = pass();
  deck.answer(root, root, ONE, 7, "");
  deck.answer(second, root, ONE, 7, "");
  end(deck, root, 8);
  deck.working([], ONE, 9);
  assert.deepEqual(
    { mid, atEnd: pass(), later: pass(), states: states(deck, root) },
    { mid: [], atEnd: ["and tag it"], later: [], states: ["answered", "answered"] },
  );
});

test("an older crash's cut prompt stays Interrupted, the resumed one is done", () => {
  const deck = new Deck();
  const root = deck.prompt("old", ONE, 1);
  deck.start(root, ONE, 2);
  deck.cut(root, ONE, 3);
  const resumed = deck.prompt("publish", ONE, 10, root);
  deck.start(resumed, ONE, 11);
  const pass = passes(deck);
  pass();
  deck.cut(resumed, ONE, 12);
  deck.working([root], ONE, 13);
  pass();
  deck.answer(resumed, root, ONE, 14, "");
  end(deck, root, 15);
  deck.working([], ONE, 16);
  assert.deepEqual(
    { atEnd: pass(), states: states(deck, root) },
    { atEnd: ["publish"], states: ["cut", "answered"] },
  );
});

test("the resumed work is stopped by a removal: no answer, no Work done", () => {
  const { deck, root, pass } = running("publish");
  deck.cut(root, ONE, 3);
  deck.working([root], ONE, 4);
  pass();
  end(deck, root, 5);
  deck.working([], ONE, 6);
  assert.deepEqual({ atEnd: pass(), states: states(deck, root) }, { atEnd: [], states: ["cut"] });
});

test("background work alone: the close writes no end, one Work done at the resumed end", () => {
  const { deck, root, pass } = running("watch");
  deck.working([root], ONE, 3);
  deck.answer(root, root, ONE, 4);
  const answered = pass();
  deck.working([], ONE, 5);
  const away = pass();
  deck.working([root], ONE, 6);
  const resumed = pass();
  end(deck, root, 7);
  deck.working([], ONE, 8);
  assert.deepEqual(
    { answered, away, resumed, atEnd: pass(), later: pass() },
    { answered: [], away: [], resumed: [], atEnd: ["watch"], later: [] },
  );
});
