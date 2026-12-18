/**
 * What a thread says of itself in the screens' words, over views shaped as the link delivers them: the title, the count of replies, the
 * session's line, the account's line, a scheduled run's line and the guess at the next prompt (step D2 design,
 * 3.1 and 3.2; step E1 design, 3.1 and 3.2); synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { apiBots, windows } from "../../../desktop/pages/shared/reading/derived.ts";
import {
  replies,
  shownSessionTitle,
  shownTitle,
  threadTitle,
} from "../../../desktop/pages/shared/reading/naming.ts";
import {
  emptyReading,
  type ReadingState,
  takeUsage,
  takeViews,
} from "../../../desktop/pages/shared/reading/reading.ts";
import { usageLine } from "../../../desktop/pages/shared/reading/session-text.ts";
import { isRunLine, isTurnEnd, type Thread } from "../../../desktop/pages/shared/reading/thread.ts";
import { filled, hexOf, messageView } from "./fixtures.ts";

const ALICE = 2;
const BOT = 3;
const BOB = 7;
const BOT_ID = hexOf(BOT, 32);

type Ref = [number, number];

interface Put {
  to?: number;
  re?: Ref;
  time?: number;
}

/** A model with one session of the bot in `channel`, opened by a prompt of alice's. */
class Session {
  state: ReadingState;
  position = 1;
  readonly channel: number;
  readonly prompt: Ref;

  constructor(text = "fix the tests\nplease", channel = 1, state = emptyReading()) {
    this.channel = channel;
    this.state = state;
    this.prompt = [ALICE, this.position];
    this.put(2, ALICE, { text }, { to: BOT });
    this.put(3, BOT, {}, { re: this.prompt });
  }

  /** The hex of the opening prompt's reference, which keys the session's thread. */
  get key(): string {
    return hexOf(ALICE, 32) + hexOf(this.prompt[1], 16);
  }

  /** A content that names a thread is in the session's, as its header says too. */
  put(kind: number, sender: number, body: Record<string, unknown>, options: Put = {}): void {
    const at = this.position++;
    const view = messageView({
      kind,
      sender,
      name: at,
      position: at,
      text: body,
      time: 1_700_000_000_000 + at * 1000,
      thread: "thread" in body ? this.prompt : null,
      ...options,
    });
    this.state = takeViews(this.state, [{ ...view, channel: filled(this.channel, 32) }]);
  }

  get thread(): Thread {
    return this.state.channels.get(hexOf(this.channel, 32))?.threads.get(this.key) as Thread;
  }

  say(say: string, markdown: string, from = BOT, extra = {}, time?: number): void {
    const body = { thread: this.key, say, markdown, ...extra };
    this.put(1, from, body, time === undefined ? {} : { time });
  }

  answer(markdown = "Done."): void {
    this.put(5, BOT, { thread: this.key, markdown }, { re: this.prompt });
  }

  run(at: unknown = 1_763_999_940_000, from = BOT): void {
    this.put(1, from, { thread: this.key, say: "run", at, markdown: "Running scheduled task" });
  }

  next(guess: unknown = "run the tests", from = BOT): void {
    this.put(1, from, { thread: this.key, say: "next", next: guess });
  }

  typed(text = "and now this"): void {
    this.put(2, ALICE, { thread: this.key, text }, { to: BOT });
  }

  usage(at: number, percent?: number, cost?: number): void {
    this.state = takeUsage(this.state, {
      do: "usage",
      bot: filled(BOT, 32),
      usage: {
        at,
        session: percent === undefined ? null : { percent, resetsAt: null },
        week: null,
        ...(cost !== undefined && { cost }),
      },
    });
  }

  /** The last item of the thread, which is a message. */
  get lastMessage() {
    const item = this.thread.items.at(-1);
    assert.equal(item?.item, "message");
    return item as Extract<typeof item, { item: "message" }>;
  }
}

const windowUsage = (at: number, percent: number) => ({
  at,
  session: { percent, resetsAt: null },
  week: null,
});
const costUsage = (at: number, cost: number) => ({ at, session: null, week: null, cost });

const stacked = `e${"́".repeat(31)}`;
const written = `e${"́".repeat(30)}[U+0301]`;

// MARK: the title, the replies and the session's lines

test("a title of the bot names the thread and is no reply", () => {
  const s = new Session();
  assert.equal(threadTitle(s.thread), "fix the tests", "the root's first line before any");
  s.answer();
  const last = s.thread.lastReply;
  s.say("title", "Fix the turn-end message", BOT, {}, 1_700_000_900_000);
  s.say("title", "", BOT, {}, 1_700_000_950_000);
  assert.equal(threadTitle(s.thread), "Fix the turn-end message");
  assert.equal(s.thread.sessionTitle, "Fix the turn-end message", "an empty title is ignored");
  assert.equal(replies(s.thread), 1);
  assert.equal(s.thread.lastReply, last, "a title does not move the last reply");
  s.say("title", "Rename it");
  assert.equal(threadTitle(s.thread), "Rename it", "the newest in position order");
});

test("the title as drawn writes the marks of a character after the 30th", () => {
  const s = new Session();
  assert.equal(shownSessionTitle(s.thread), undefined, "no title of the session's own");
  assert.equal(shownTitle(s.thread), "fix the tests");
  s.say("title", `Fix ${stacked} ‮`);
  assert.equal(shownSessionTitle(s.thread), `Fix ${written} [U+202E]`);
  assert.equal(shownTitle(s.thread), `Fix ${written} [U+202E]`);
  assert.equal(threadTitle(s.thread), `Fix ${stacked} ‮`);
});

test("a title from another sender changes nothing", () => {
  const s = new Session();
  s.say("title", "Not mine", BOB);
  assert.equal(s.thread.sessionTitle, undefined);
  assert.equal(threadTitle(s.thread), "fix the tests");
  assert.equal(replies(s.thread), 1, "drawn as a plain text");
});

test("a turn-end message is a line under the reply and no reply", () => {
  const s = new Session();
  s.answer();
  s.say("turn-end", "4m 12s", BOT, {}, 1_700_000_800_000);
  assert.equal(replies(s.thread), 1);
  assert.equal(s.thread.lastReply, 1_700_000_800_000, "it moves the last reply");
  assert.ok(isTurnEnd(s.thread, s.lastMessage));
  s.say("turn-end", "", BOT, { session: "Opus 5.5" });
  assert.equal(s.thread.items.length, 2, "none when its length is empty");
});

test("a turn-end message from a member's device is a plain text", () => {
  const s = new Session();
  s.say("turn-end", "4m 12s", BOB, {
    session: "⚡ bypass permissions on",
    usage: windowUsage(5, 9),
  });
  assert.equal(replies(s.thread), 1);
  assert.equal(isTurnEnd(s.thread, s.lastMessage), false);
  assert.equal(s.thread.session, undefined);
  assert.equal(s.thread.costUsage, undefined);
});

test("the header's line is the newest end's, and an end without one leaves it", () => {
  const s = new Session();
  s.say("turn-end", "1s", BOT, { session: "Opus 5.5" });
  s.say("turn-end", "2s", BOT, { session: "⚡ bypass permissions on · Opus 5.5 · ctx 34%" });
  s.say("turn-end", "3s");
  assert.equal(s.thread.session, "⚡ bypass permissions on · Opus 5.5 · ctx 34%");
});

test("the replies count one answer once, a run of unreadable messages once and no line", () => {
  const s = new Session();
  const part = (markdown: string) => s.put(4, BOT, { thread: s.key, markdown }, { re: [BOT, 200] });
  part("one ");
  s.say("task", "", BOT, { task: { title: "Run: make", status: "complete" } });
  part("two");
  assert.equal(s.thread.items.filter((item) => item.item === "answer").length, 2, "two segments");
  assert.equal(replies(s.thread), 1);
  s.put(5, BOT, { thread: s.key }, { re: [BOT, 201] });
  s.put(5, BOT, { thread: s.key }, { re: [BOT, 202] });
  assert.equal(replies(s.thread), 2, "the run that cannot be read is the one row drawn");
});

// MARK: the account's line

test("the bot's row is its own report and no turn-end message moves it", () => {
  const first = new Session();
  first.usage(2_000, 80);
  first.say("turn-end", "1s", BOT, { usage: windowUsage(3_000, 5) });
  const second = new Session("fix", 2, first.state);
  second.say("turn-end", "1s", BOT, { usage: windowUsage(4_000, 10) });
  assert.equal(windows(second.state.usages).get(BOT_ID)?.session?.percent, 80);
  second.usage(1_000, 7);
  assert.equal(windows(second.state.usages).get(BOT_ID)?.session?.percent, 7);
});

test("a cost alone is a usage of the thread and of the bot's report, never its windows", () => {
  const s = new Session();
  s.usage(1_000, 10);
  s.say("turn-end", "1s", BOT, { usage: costUsage(2_000, 1.84) });
  assert.equal(
    windows(s.state.usages).get(BOT_ID)?.at,
    1_000,
    "the turn-end message's cost is the thread's",
  );
  assert.equal(s.thread.costUsage?.cost, 1.84);
  assert.equal(apiBots(s.state.usages).size, 0, "a bot is an API bot by its own report");
  s.usage(3_000, undefined, 1.84);
  assert.equal(windows(s.state.usages).get(BOT_ID), undefined, "no window");
  assert.deepEqual([...apiBots(s.state.usages)], [BOT_ID]);
  s.say("turn-end", "1s", BOT, { usage: costUsage(1_500, 9) });
  assert.equal(s.thread.costUsage?.cost, 1.84, "the thread's newest by its own time");
});

/** The account's line of the session, as a screen asks for it. */
const line = (
  s: Session,
  plan?: string,
  { profileRead = true, place = "composer" as "composer" | "bots", now = 1_764_000_000_000 } = {},
) =>
  usageLine({
    profileRead,
    plan,
    windows: windows(s.state.usages).get(BOT_ID),
    cost: s.thread.costUsage,
    apiSeen: apiBots(s.state.usages).has(BOT_ID),
    place,
    now,
  });

test("the cost is the thread's own and API seen is the bot's", () => {
  const first = new Session();
  first.say("turn-end", "1s", BOT, { usage: costUsage(1_763_999_820_000, 1.84) });
  first.usage(1_763_999_820_000, undefined, 1.84);
  const second = new Session("fix", 2, first.state);
  assert.equal(second.thread.costUsage, undefined);
  first.state = second.state;
  assert.equal(line(first), "API · $1.84 this session");
  assert.equal(line(second), "API", "another thread's cost is not this thread's");
  assert.equal(line(second, undefined, { place: "bots" }), "API");
  second.say("turn-end", "1s", BOT, { usage: costUsage(1_763_999_900_000, 0.5) });
  assert.equal(line(second), "API · $0.50 this session");
});

test("the rows of the account's line", () => {
  const s = new Session();
  assert.equal(line(s), undefined, "no account and nothing seen: no line, not API");
  assert.equal(line(s, "Claude Max"), "Claude Max", "a plan with no window read");
  assert.equal(line(s, "Claude Max", { profileRead: false }), undefined);
  s.say("turn-end", "1s", BOT, { usage: windowUsage(1_763_999_820_000, 40) });
  assert.equal(line(s, "Claude Max"), "Claude Max", "a turn-end message is no report of the bot");
  s.usage(1_763_999_820_000, 40);
  assert.equal(line(s, "Claude Max"), "Claude Max · 5h 40%");
  assert.equal(line(s, "Claude Max", { now: 1_764_000_600_001 }), "Claude Max · 5h 40%");
  assert.equal(line(s), undefined, "windows without a cost never make an API account");
});

// MARK: the run line

const watched = () => new Session("watch the build");

test("a run line of the bot is an item and no reply", () => {
  const s = watched();
  s.answer();
  const before = s.thread.lastReply as number;
  s.run();
  assert.equal(replies(s.thread), 1);
  assert.ok(isRunLine(s.thread, s.lastMessage));
  assert.ok((s.thread.lastReply as number) > before, "it moves the last reply");
});

test("a run line from another sender or with no time is a plain text", () => {
  const s = watched();
  s.run(undefined, BOB);
  s.put(1, BOT, { thread: s.key, say: "run", markdown: "Running scheduled task" });
  s.run("noon");
  assert.equal(replies(s.thread), 3, "each is drawn as the text it says");
  for (const item of s.thread.items)
    if (item.item === "message") assert.equal(isRunLine(s.thread, item), false);
});

// MARK: the hint

test("the hint is the newest guess of the bot and no reply", () => {
  const s = watched();
  s.answer();
  s.next("run the tests");
  assert.equal(s.thread.hint, "run the tests");
  assert.equal(replies(s.thread), 1, "no row, no reply");
  assert.equal(s.thread.items.length, 1, "the guess is no item");
  s.next("commit it");
  assert.equal(s.thread.hint, "commit it");
});

test("the hint does not depend on whether the guess or the work's end lands first", () => {
  const s = watched();
  s.answer();
  s.say("turn-end", "4s");
  s.next();
  assert.equal(s.thread.hint, "run the tests");
  const t = watched();
  t.answer();
  t.next();
  t.say("turn-end", "4s");
  t.say("title", "Watch the build");
  assert.equal(t.thread.hint, "run the tests", "a work's end and a title of the bot leave it");
});

test("any later item clears the hint", () => {
  const later: [string, (s: Session) => void][] = [
    ["a prompt of the person", (s) => s.typed()],
    ["an answer", (s) => s.answer("More.")],
    ["a run line", (s) => s.run()],
    ["a text of the bot", (s) => s.say("say", "Anything else?")],
    ["a text of another sender", (s) => s.say("say", "hello", BOB)],
    ["a work's end of another sender", (s) => s.say("turn-end", "4s", BOB)],
  ];
  for (const [name, act] of later) {
    const s = watched();
    s.answer();
    s.next();
    assert.notEqual(s.thread.hint, undefined, name);
    act(s);
    assert.equal(s.thread.hint, undefined, name);
  }
});

test("a guess made before a prompt already in the thread is stale", () => {
  const s = watched();
  s.answer();
  s.typed(); // on the network before the guess landed
  s.next();
  assert.equal(s.thread.hint, undefined);
  // The bot's run line and work's end between the prompt and the guess do not make it fresh.
  s.run();
  s.say("turn-end", "4s");
  s.next();
  assert.equal(s.thread.hint, undefined);
  s.answer("Done again.");
  s.next("run the tests");
  assert.equal(s.thread.hint, "run the tests");
});

test("a guess after a run line and a work's end stands when the item before is the bot's own", () => {
  const s = watched();
  s.answer();
  s.run();
  s.say("turn-end", "4s");
  s.next();
  assert.equal(s.thread.hint, "run the tests");
});

test("only the thread's bot gives a hint", () => {
  const s = watched();
  s.answer();
  s.next(undefined, BOB);
  assert.equal(s.thread.hint, undefined);
  s.next("");
  assert.equal(s.thread.hint, undefined);
  s.next(5);
  assert.equal(s.thread.hint, undefined);
});

test("a guess is no row and does not move the last reply", () => {
  const s = watched();
  s.answer();
  const before = s.thread.lastReply;
  s.next();
  assert.equal(s.thread.lastReply, before);
});

test("a line of the bot under the opening prompt takes the hint away too", () => {
  const s = watched();
  s.answer();
  s.next();
  assert.notEqual(s.thread.hint, undefined);
  // The bot's line that answers the opening prompt itself (no `thread`, `re` the root): an item like any other.
  s.put(1, BOT, { markdown: "A word for the prompt" }, { re: s.prompt });
  assert.equal(s.thread.hint, undefined);
});
