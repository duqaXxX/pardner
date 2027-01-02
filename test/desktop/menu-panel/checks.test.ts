/**
 * The end of the checks of a thread's own change requests (code host design 6.1): each row is a run of the app, one pass of
 * `changes` after each step over the real reading, with what it has seen of the checks kept between the passes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ChecksSeen, NOTHING_SEEN } from "../../../app/pages/menu-panel/model/checks.ts";
import { changes, newest } from "../../../app/pages/menu-panel/model/plan.ts";
import { emptyReading } from "../../../app/pages/shared/reading/reading.ts";
import { ALICE, at, BOT, bash, keyOf, ONE, ONE_ID, type Ref, TWO } from "../requests/deck.ts";
import { ChecksDeck, endedAt, pull, repository } from "./checks-deck.ts";

const [A, B] = [0, 1];

/** One step, then what the pass after it tells, as `A #42 passed`: nothing when `told` is absent. */
type Step = { readonly told?: readonly string[] } & (
  | { readonly work: number; readonly repositories: ReturnType<typeof repository>[] }
  | { readonly run: number }
  | { readonly stop: number }
  /** The turn's end and what the bot then says the thread did, in one delivery. */
  | { readonly stopWith: number; readonly repositories: ReturnType<typeof repository>[] }
  | { readonly aside: number }
  /** The thread's bot says a text of its own, as a turn the agent started does. */
  | { readonly speaks: number }
  | { readonly ask: number }
  /** The app starts again over what the relay holds, with what the bot wrote for `A` while it was closed. */
  | { readonly restart: true; readonly meanwhile?: ReturnType<typeof repository>[] }
);

const says = (thread: number, ...items: ReturnType<typeof pull>[]) => ({
  work: thread,
  repositories: [repository(items)],
});

const CASES: readonly (readonly [string, readonly Step[]])[] = [
  [
    "pending, then passed",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "none yet, then passed",
    [
      says(A, pull(42, "a1", "none")),
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "a check that fails while others run tells nothing before the end",
    [
      says(A, pull(42, "a1", "pending")),
      says(A, pull(42, "a1", "failing")),
      { ...says(A, pull(42, "a1", "failed")), told: ["A #42 failed"] },
    ],
  ],
  [
    "an app started after the checks ended tells none",
    [says(A, pull(42, "a1", "passed")), { restart: true }, says(A, pull(42, "a1", "passed"))],
  ],
  [
    "checks that end while the app is closed are not told at its next start",
    [
      says(A, pull(42, "a1", "pending")),
      { restart: true, meanwhile: [repository([pull(42, "a1", "failed")])] },
      says(A, pull(42, "a1", "failed")),
    ],
  ],
  [
    "an app started with the checks pending is told their end",
    [
      says(A, pull(42, "a1", "pending")),
      { restart: true },
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "the same word again tells nothing more",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
      says(A, pull(42, "a1", "passed")),
    ],
  ],
  [
    "a rerun on the same head is told once",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, pull(42, "a1", "failed")), told: ["A #42 failed"] },
      says(A, pull(42, "a1", "pending")),
      says(A, pull(42, "a1", "passed")),
    ],
  ],
  [
    "a new head is told again",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, pull(42, "a1", "failed")), told: ["A #42 failed"] },
      says(A, pull(42, "b2", "none")),
      { ...says(A, pull(42, "b2", "passed")), told: ["A #42 passed"] },
      // Back to a head already told, as a push forced back to it.
      says(A, pull(42, "a1", "pending")),
      says(A, pull(42, "a1", "passed")),
    ],
  ],
  [
    "a new head first seen with its checks ended tells nothing",
    [says(A, pull(42, "a1", "pending")), says(A, pull(42, "b2", "passed"))],
  ],
  [
    "two threads hold the request: one notice",
    [
      says(A, pull(42, "a1", "pending")),
      says(B, pull(42, "a1", "pending")),
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
      says(B, pull(42, "a1", "passed")),
    ],
  ],
  [
    "checks that end while the thread runs are told neither then nor when it stops",
    [
      says(A, pull(42, "a1", "pending")),
      { run: A },
      says(A, pull(42, "a1", "passed")),
      { stop: A },
      says(A, pull(42, "a1", "passed")),
    ],
  ],
  [
    "a thread that stops with the checks pending is told their end",
    [
      { run: A },
      says(A, pull(42, "a1", "pending")),
      { stop: A },
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "checks learned with the turn's end are told",
    [
      says(A, pull(42, "a1", "pending")),
      { run: A },
      {
        stopWith: A,
        repositories: [repository([pull(42, "a1", "passed")])],
        told: ["A #42 passed"],
      },
    ],
  ],
  [
    "a rerun after checks that ended in a turn is told",
    [
      says(A, pull(42, "a1", "pending")),
      { run: A },
      says(A, pull(42, "a1", "failed")),
      { stop: A },
      says(A, pull(42, "a1", "pending")),
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "a thread the bot works on aside is running",
    [says(A, pull(42, "a1", "pending")), { aside: A }, says(A, pull(42, "a1", "passed"))],
  ],
  [
    "a thread that waits for the owner is not running",
    [
      says(A, pull(42, "a1", "pending")),
      { ask: A },
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "of two holders the one that does not run tells it",
    [
      says(A, pull(42, "a1", "pending")),
      says(B, pull(42, "a1", "pending")),
      { run: A },
      says(A, pull(42, "a1", "passed")),
      { ...says(B, pull(42, "a1", "passed")), told: ["B #42 passed"] },
    ],
  ],
  [
    "a request that is not the thread's own tells nothing",
    [
      says(A, pull(42, "a1", "pending", { own: undefined })),
      says(A, pull(42, "a1", "passed", { own: undefined })),
    ],
  ],
  [
    "a request closed without a merge tells nothing",
    [says(A, pull(42, "a1", "pending")), says(A, pull(42, "a1", "failed", { state: "closed" }))],
  ],
  [
    "a request reopened after its checks ended while it was closed tells nothing",
    [
      says(A, pull(42, "a1", "pending")),
      says(A, pull(42, "a1", "pending", { state: "closed" })),
      says(A, pull(42, "a1", "passed")),
    ],
  ],
  [
    "a request reopened with its checks pending is told their end",
    [
      says(A, pull(42, "a1", "pending")),
      says(A, pull(42, "a1", "pending", { state: "closed" })),
      says(A, pull(42, "a1", "pending")),
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "a merged request is told: under auto-merge the merge comes as the checks pass",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, pull(42, "a1", "passed", { state: "merged" })), told: ["A #42 passed"] },
    ],
  ],
  [
    "a request with no head, of an older bot, tells nothing",
    [says(A, pull(42, undefined, "pending")), says(A, pull(42, undefined, "passed"))],
  ],
  [
    "no checks after their end on one head are no none yet",
    [
      says(A, pull(42, "a1", "passed")),
      says(A, pull(42, "a1", "none")),
      says(A, pull(42, "a1", "passed")),
    ],
  ],
  [
    "checks the host keeps back for one read are still waited for",
    [
      says(A, pull(42, "a1", "pending")),
      says(A, pull(42, "a1", "none")),
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "a number in two repositories is two requests, told in one pass",
    [
      {
        work: A,
        repositories: [
          repository([pull(1, "a1", "pending")]),
          repository(
            [pull(1, "a1", "pending", { url: "https://example.com/o/web/pull/1" })],
            "o/web",
          ),
        ],
      },
      {
        work: A,
        repositories: [
          repository([pull(1, "a1", "passed")]),
          repository(
            [pull(1, "a1", "failed", { url: "https://example.com/o/web/pull/1" })],
            "o/web",
          ),
        ],
        told: ["A #1 passed", "A #1 failed"],
      },
    ],
  ],
  [
    "a request with no address is named by its repository and number",
    [
      says(A, pull(1, "a1", "pending", { url: "" }), pull(2, "a1", "pending", { url: "" })),
      {
        ...says(A, pull(1, "a1", "passed", { url: "" }), pull(2, "a1", "passed", { url: "" })),
        told: ["A #1 passed", "A #2 passed"],
      },
    ],
  ],
];

// The steps of a case are ten seconds apart from 110, so that checks said to end at `EARLY` ended before whatever a step's thread
// says, and at `LATE` after it. Both are after the two threads' first answers, at 5 and 15.
const [EARLY, LATE] = [50, 1000];
const early = (standing: "failed" | "passed", more = {}) =>
  pull(42, "a1", standing, { ...endedAt(standing, EARLY), ...more });
const late = (standing: "failed" | "passed") => pull(42, "a1", standing, endedAt(standing, LATE));

/** The rows of the table of what was known of a head and what is read now (check notices design 3), and the answer rule (design 2). */
const ROWS: readonly (readonly [string, readonly Step[]])[] = [
  [
    "checks that ended after the thread's last word are told",
    [
      says(A, pull(42, "a1", "pending")),
      { speaks: A },
      { ...says(A, late("passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "checks that ended before the thread's last word are not told",
    [says(A, pull(42, "a1", "pending")), { speaks: A }, says(A, early("passed"))],
  ],
  [
    "failed checks that ended before the thread's last word are not told either",
    [says(A, pull(42, "a1", "pending")), { speaks: A }, says(A, early("failed"))],
  ],
  [
    // The second step's time.
    "checks that ended at the instant of the thread's last word are not after it",
    [
      says(A, pull(42, "a1", "pending")),
      { speaks: A },
      says(A, pull(42, "a1", "passed", endedAt("passed", 120))),
    ],
  ],
  [
    "a bot that says no end is told as before, whatever the thread said since",
    [
      says(A, pull(42, "a1", "pending")),
      { speaks: A },
      { ...says(A, pull(42, "a1", "passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "of two holders the one that has said nothing since the end tells it",
    [
      says(A, pull(42, "a1", "pending")),
      says(B, pull(42, "a1", "pending")),
      { speaks: A },
      says(A, early("passed")),
      { ...says(B, early("passed")), told: ["B #42 passed"] },
    ],
  ],
  [
    "passed and not told, then failed: told",
    [
      says(A, pull(42, "a1", "pending")),
      { speaks: A },
      says(A, early("passed")),
      { ...says(A, late("failed")), told: ["A #42 failed"] },
      says(A, pull(42, "a1", "pending")),
      says(A, late("failed")),
    ],
  ],
  [
    "first seen passed, then failed: told",
    [says(A, late("passed")), { ...says(A, late("failed")), told: ["A #42 failed"] }],
  ],
  [
    "first seen failed, then passed or failed: nothing",
    [says(A, late("failed")), says(A, late("passed")), says(A, late("failed"))],
  ],
  [
    "ended and not told, then pending again: the next end is told",
    [
      says(A, pull(42, "a1", "pending")),
      { speaks: A },
      says(A, early("passed")),
      says(A, pull(42, "a1", "pending")),
      { ...says(A, late("passed")), told: ["A #42 passed"] },
    ],
  ],
  [
    "told passed, then pending again and passed: nothing",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, late("passed")), told: ["A #42 passed"] },
      says(A, pull(42, "a1", "pending")),
      says(A, late("passed")),
    ],
  ],
  [
    "told passed, then failed: told once more, and nothing after",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, late("passed")), told: ["A #42 passed"] },
      { ...says(A, late("failed")), told: ["A #42 failed"] },
      says(A, late("passed")),
      says(A, pull(42, "a1", "pending")),
      says(A, late("failed")),
      says(A, pull(42, "a1", "pending")),
      says(A, late("passed")),
    ],
  ],
  [
    "told passed, then pending and failed: told",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, late("passed")), told: ["A #42 passed"] },
      says(A, pull(42, "a1", "pending")),
      { ...says(A, late("failed")), told: ["A #42 failed"] },
    ],
  ],
  [
    "told passed, then a failure the thread has spoken of: kept silent, and remembered as failed",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, late("passed")), told: ["A #42 passed"] },
      { speaks: A },
      says(A, early("failed")),
      // Failed and not told: pending again is not ended, and the next failure is told.
      says(A, pull(42, "a1", "pending")),
      { ...says(A, late("failed")), told: ["A #42 failed"] },
    ],
  ],
  [
    "told passed, then failed while the thread runs: nothing, also once it stops",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, late("passed")), told: ["A #42 passed"] },
      { run: A },
      says(A, late("failed")),
      { stop: A },
      says(A, late("failed")),
    ],
  ],
  [
    "failed and not told, then passed: nothing",
    [
      says(A, pull(42, "a1", "pending")),
      { speaks: A },
      says(A, early("failed")),
      says(A, late("passed")),
      says(A, late("failed")),
    ],
  ],
  [
    "told failed, then passed or failed with no run seen: nothing",
    [
      says(A, pull(42, "a1", "pending")),
      { ...says(A, late("failed")), told: ["A #42 failed"] },
      says(A, late("passed")),
      says(A, late("failed")),
    ],
  ],
  [
    "failed told by one thread: the other that saw it pass says nothing more",
    [
      says(A, pull(42, "a1", "pending")),
      says(B, late("passed")),
      { ...says(A, late("failed")), told: ["A #42 failed"] },
      says(B, late("failed")),
      says(B, pull(42, "a1", "pending")),
      says(B, late("passed")),
    ],
  ],
  [
    "passed is told once for a head, and its failure by whichever holder sees it first",
    [
      says(A, pull(42, "a1", "pending")),
      says(B, pull(42, "a1", "pending")),
      { ...says(A, late("passed")), told: ["A #42 passed"] },
      says(B, late("passed")),
      { ...says(B, late("failed")), told: ["B #42 failed"] },
      says(A, late("failed")),
    ],
  ],
  [
    "a failure that ended before the pass told, read late from another holder, is not told",
    [
      says(A, pull(42, "a1", "pending")),
      says(B, pull(42, "a1", "pending")),
      { ...says(A, late("passed")), told: ["A #42 passed"] },
      says(B, early("failed")),
    ],
  ],
];

/** A text of the thread's bot in the thread, of no prompt. */
function speaks(deck: ChecksDeck, root: Ref, seconds: number): void {
  deck.send("text", ONE, BOT, { say: "say", markdown: "The checks are done." }, seconds, {
    thread: root,
  });
}

/** Runs `steps` over two sessions that ended their first turn, asserting what each pass tells. */
function run(steps: readonly Step[]): void {
  const deck = new ChecksDeck();
  const roots = [deck.ended("one", ONE, 0, 5), deck.ended("two", ONE, 10, 15)];
  const running: Ref[] = [];
  let old = deck.reading;
  let seen: ChecksSeen = NOTHING_SEEN;
  let seconds = 100;
  const root = (thread: number) => roots[thread] as Ref;
  for (const [at, step] of steps.entries()) {
    seconds += 10;
    if ("work" in step) deck.work(root(step.work), seconds, step.repositories);
    else if ("run" in step) {
      const prompt = deck.prompt("again", ONE, seconds, root(step.run));
      deck.start(prompt, ONE, seconds + 1);
      running[step.run] = prompt;
    } else if ("stop" in step || "stopWith" in step) {
      const thread = "stop" in step ? step.stop : step.stopWith;
      deck.answer(running[thread] as Ref, root(thread), ONE, seconds);
      if ("stopWith" in step) deck.work(root(thread), seconds + 1, step.repositories);
    } else if ("speaks" in step) speaks(deck, root(step.speaks), seconds);
    else if ("aside" in step) deck.working([root(step.aside)], ONE, seconds);
    else if ("ask" in step) deck.request(bash("ls"), root(step.ask), ONE, seconds);
    else {
      if (step.meanwhile) deck.work(root(A), seconds, step.meanwhile);
      old = emptyReading();
      seen = NOTHING_SEEN;
    }
    const now = deck.reading;
    const found = changes("restart" in step ? now : old, now, {
      seen: newest(old),
      heads: new Map(),
      raised: new Set(),
      again: new Set(),
      checks: seen,
      current: true,
    });
    old = now;
    seen = found.checks;
    const told = found.changes.flatMap((change) => {
      if (change.is !== "checks") return [];
      const thread = roots.findIndex((one) => keyOf(one) === change.place.thread);
      const outcome = change.item.checks.failing > 0 ? "failed" : "passed";
      return [`${"AB"[thread]} #${change.item.number} ${outcome}`];
    });
    assert.deepEqual(told, step.told ?? [], `step ${at + 1}`);
  }
}

for (const [name, steps] of [...CASES, ...ROWS]) test(name, () => run(steps));

/** One message, or a few, of the thread `root`, at `seconds`; a hidden prompt of the thread is one of them. */
type Writes = (deck: ChecksDeck, root: Ref, seconds: number) => void;

const botText =
  (say: string): Writes =>
  (deck, root, seconds) => {
    deck.send("text", ONE, BOT, { say, markdown: "Words." }, seconds, { thread: root });
  };

/** A prompt of the owner's in the thread and the message the bot closes its turn with. */
const answered =
  (closing: object): Writes =>
  (deck, root, seconds) => {
    const prompt = deck.send("prompt", ONE, ALICE, { text: "/go" }, seconds, {
      to: BOT,
      thread: root,
    });
    deck.send("closing", ONE, BOT, closing, seconds, { re: prompt, thread: root });
  };

/** A control of the owner's on the thread, its start and the bot's answer to it. */
const controlled =
  (control: object, answer: object): Writes =>
  (deck, root, seconds) => {
    const asked = deck.send("control", ONE, ALICE, control, seconds, { to: BOT, thread: root });
    const start = deck.send("started", ONE, BOT, {}, seconds, { re: asked, thread: root });
    deck.send("control-answer", ONE, BOT, answer, seconds, { re: start, thread: root });
  };

/** What the thread's bot says of a session's words: after checks that ended before it, their end is not told. */
const COUNTED: readonly (readonly [string, Writes])[] = [
  ["a whole answer to a prompt", answered({ texts: ["Done."] })],
  ["a text of a turn the agent started", botText("say")],
  [
    "the newest of two words, wherever each stands",
    (deck, root, seconds) => {
      botText("say")(deck, root, seconds);
      // Placed after it, with a time before the checks ended.
      botText("say")(deck, root, 100);
    },
  ],
  [
    "a line that answers the opening prompt",
    (deck, root, seconds) => {
      deck.send("text", ONE, BOT, { say: "say", markdown: "Resumed." }, seconds, { re: root });
    },
  ],
];

/** What the thread gets that is no session's words: it silences nothing. */
const NOT_COUNTED: readonly (readonly [string, Writes])[] = [
  ["an empty answer", answered({ texts: [""] })],
  ["a refusal of a word", answered({ texts: ["No such model."], session: false })],
  ["a file the owner opened", controlled({ do: "open", path: "a.md" }, { markdown: "" })],
  ["a file that did not open", controlled({ do: "open", path: "a.md" }, { markdown: "No file." })],
  ["a panel's answer", controlled({ panel: "files" }, { markdown: "Not here." })],
  [
    "what becomes of a request the owner replied to",
    (deck, root, seconds) => {
      const request = deck.request(bash("ls"), root, ONE, seconds);
      deck.send("decision", ONE, ALICE, { answer: { type: "permission", allow: true } }, seconds, {
        to: BOT,
        re: request,
        thread: root,
      });
      deck.send("outcome", ONE, BOT, { markdown: "Too late." }, seconds, {
        re: request,
        thread: root,
      });
    },
  ],
  [
    "a scheduled run's line",
    (deck, root, seconds) => {
      const run = { at: 0, title: "Run", status: "complete", scheduledAt: 1 };
      deck.send("line", ONE, BOT, run, seconds, { thread: root });
    },
  ],
  [
    "a work's end",
    (deck, root, seconds) => {
      deck.send("work-done", ONE, BOT, { duration: "4s" }, seconds, { thread: root });
    },
  ],
  ["a word the bot tells", botText("tell")],
  ["a notice of the bot's", botText("notice")],
  [
    "a stopped turn's part and cut",
    (deck, root, seconds) => {
      const prompt = deck.prompt("more", ONE, seconds, root);
      deck.start(prompt, ONE, seconds);
      deck.send("piece", ONE, BOT, { at: 0, markdown: "Looking" }, seconds, {
        re: [BOT, 0xf1],
        thread: root,
      });
      deck.cut(prompt, ONE, seconds);
    },
  ],
  [
    "a text of another bot",
    (deck, root, seconds) => {
      deck.send("text", ONE, TWO, { say: "say", markdown: "Words." }, seconds, { thread: root });
    },
  ],
];

/**
 * The turn that reports a background task, as the relay module writes it: the prompt answered with its task still open, the task's
 * end, then the report as a text of its own and the work's end. All of it before 100.
 */
function reported(deck: ChecksDeck): Ref {
  const root = deck.prompt("push, and tell me how it goes", ONE, 0);
  deck.start(root, ONE, 1);
  const task = { at: 0, title: "Wait", task: true };
  const running = { ...task, status: "in_progress" };
  const line = deck.send("line", ONE, BOT, running, 2, { re: root, thread: root });
  deck.answer(root, root, ONE, 5, "I will report when the task ends.");
  const done = { status: "complete" };
  deck.send("line-change", ONE, BOT, done, 90, { re: line, thread: root });
  speaks(deck, root, 95);
  deck.send("work-done", ONE, BOT, { duration: "4s" }, 96, { thread: root });
  return root;
}

/** Whether checks that ended at 150, read after what `writes` adds at 200, are told in the thread of a report turn. */
function toldAfter(writes: Writes): boolean {
  const deck = new ChecksDeck();
  const root = reported(deck);
  deck.work(root, 100, [repository([pull(42, "a1", "pending")])]);
  const known = {
    heads: new Map<string, number>(),
    raised: new Set<string>(),
    again: new Set<string>(),
    current: true,
  };
  const before = deck.reading;
  const { checks } = changes(before, before, {
    ...known,
    seen: newest(before),
    checks: NOTHING_SEEN,
  });
  writes(deck, root, 200);
  deck.work(root, 210, [repository([pull(42, "a1", "passed", endedAt("passed", 150))])]);
  const found = changes(before, deck.reading, { ...known, seen: newest(before), checks });
  return found.changes.some((change) => change.is === "checks");
}

for (const [name, writes] of COUNTED)
  test(`after the checks ended, ${name} keeps their end silent`, () =>
    assert.equal(toldAfter(writes), false));

for (const [name, writes] of NOT_COUNTED)
  test(`after the checks ended, ${name} keeps nothing silent`, () =>
    assert.equal(toldAfter(writes), true));

test("the report turn's text is the thread's last word", () => {
  const deck = new ChecksDeck();
  const root = reported(deck);
  // The report was said at 95, the whole answer before it at 5.
  assert.equal(deck.thread(root, ONE).answeredAt, at(95));
});

test("the pass leaves what it was given as it was", () => {
  const deck = new ChecksDeck();
  const root = deck.ended("one", ONE, 0, 5);
  deck.work(root, 20, [repository([pull(42, "a1", "pending")])]);
  const known = {
    seen: new Map<string, number>(),
    heads: new Map<string, number>(),
    raised: new Set<string>(),
    again: new Set<string>(),
    checks: NOTHING_SEEN,
    current: true,
  };
  const found = changes(deck.reading, deck.reading, known);
  assert.equal(found.checks.heads.size, 1);
  assert.equal(NOTHING_SEEN.heads.size, 0);
});

test("what was seen of a thread is forgotten once every open thread is on screen without it", () => {
  const deck = new ChecksDeck();
  const root = deck.ended("one", ONE, 0, 5);
  deck.work(root, 20, [repository([pull(42, "a1", "pending")])]);
  const held = deck.reading;
  const known = {
    seen: newest(held),
    heads: new Map<string, number>(),
    raised: new Set<string>(),
    again: new Set<string>(),
    checks: NOTHING_SEEN,
    current: true,
  };
  const { checks } = changes(held, held, known);
  const gone = (current: boolean) =>
    changes(held, emptyReading(), { ...known, checks, current }).checks.heads.size;
  assert.equal(gone(false), 1, "the open threads are still to come");
  assert.equal(gone(true), 0);
  assert.equal(checks.heads.size, 1, "what the pass was given stays as it was");
});

test("a thread on screen that cannot be judged keeps what was seen of it", () => {
  const deck = new ChecksDeck();
  const root = deck.ended("one", ONE, 0, 5);
  deck.work(root, 20, [repository([pull(42, "a1", "pending")])]);
  const held = deck.reading;
  const known = {
    seen: newest(held),
    heads: new Map<string, number>(),
    raised: new Set<string>(),
    again: new Set<string>(),
    checks: NOTHING_SEEN,
    current: true,
  };
  const { checks } = changes(held, held, known);
  const channel = held.channels.get(ONE_ID);
  const thread = channel?.threads.get(keyOf(root));
  assert.ok(channel && thread);
  const broken = Object.defineProperty({ ...thread }, "requests", {
    get() {
      throw new Error("a thread that cannot be read");
    },
  });
  const threads = new Map(channel.threads).set(keyOf(root), broken);
  const now = { ...held, channels: new Map([[ONE_ID, { ...channel, threads }]]) };
  const found = changes(held, now, { ...known, checks });
  assert.ok(found.failed);
  assert.equal(found.checks.heads.size, 1);
});
