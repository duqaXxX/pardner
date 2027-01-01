/**
 * What the app reads of a turn (messages design 5 and 6): one reply for each, its pieces until the closing message replaces them, what
 * stays open after it, what a deletion of it names, and a prompt to a removed bot. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionOf } from "../../../app/pages/requests/board/rows.ts";
import { offerForAnswer } from "../../../app/pages/shared/deletion/offer.ts";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import { lastReplyWords, replies, shownBot } from "../../../app/pages/shared/reading/naming.ts";
import {
  emptyReading,
  type ReadingState,
  setOwn,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import {
  type AnswerGroup,
  answersOf,
  entries,
  queued,
  sentAnyway,
  showsSummary,
  type Thread,
  turnState,
  unsettledNote,
  whyStopped,
} from "../../../app/pages/shared/reading/thread.ts";
import { removedBot, updateNote } from "../../../app/pages/shared/rows/sender.ts";
import { answered } from "../../../app/pages/shared/rows/thread-rows.ts";
import { CHANNEL, hexOf, messageView, type ViewOptions } from "./fixtures.ts";

const ALICE = 2;
const BOT = 3;

type Ref = [number, number];

/** A channel of alice's with one bot, one message after the other. */
class World {
  state: ReadingState = emptyReading();
  position = 1;
  readonly prompt: Ref;

  constructor() {
    this.prompt = this.put("prompt", ALICE, { text: "go" }, { to: BOT });
  }

  put(
    row: NonNullable<ViewOptions["row"]>,
    sender: number,
    body: object | undefined,
    options: Partial<ViewOptions> = {},
    /** Header fields that stand in place of the row's own, as a later version writes them. */
    header: object = {},
  ): Ref {
    const at = this.position++;
    const view = messageView({
      row,
      sender,
      text: body,
      name: at,
      position: at,
      time: 1_700_000_000_000 + at * 1000,
      ...options,
    });
    this.state = takeViews(this.state, [{ ...view, ...header }]);
    return [sender, at];
  }

  /** A message of the prompt's thread that the bot writes about `re`. */
  bot(
    row: NonNullable<ViewOptions["row"]>,
    body: object,
    re: Ref,
    options: Partial<ViewOptions> = {},
    header: object = {},
  ): Ref {
    return this.put(row, BOT, body, { re, thread: this.prompt, ...options }, header);
  }

  start(prompt = this.prompt): Ref {
    return this.bot("started", {}, prompt);
  }

  piece(turn: Ref, at: number, markdown: string): void {
    this.bot("piece", { at, markdown }, turn);
  }

  closing(turn: Ref, texts: string[], body: object = {}): void {
    this.bot("closing", { texts, ...body }, turn);
  }

  line(turn: Ref, title: string, status: string, at = 0): Ref {
    return this.bot("line", { at, title, status }, turn);
  }

  get thread(): Thread {
    const channel = this.state.channels.get(hexOf(CHANNEL, 32));
    const thread = channel?.threads.get(keyOf(this.prompt));
    assert.ok(thread, "the thread is read");
    return thread;
  }

  get answers(): AnswerGroup[] {
    return this.thread.items.filter((item) => item.item === "answer");
  }

  /** The thread's message at `ref`. */
  message([sender, name]: Ref): Message {
    const { root, items } = this.thread;
    const key = keyOf([sender, name]);
    const found = [root, ...items].find((item) => item?.item === "message" && item.key === key);
    assert.ok(found?.item === "message", "the message is held");
    return found;
  }

  /** The reply's texts and lines, in the order drawn. */
  get drawn(): string[] {
    return this.thread.items.flatMap((item) =>
      item.item === "answer" ? [item.markdown] : item.item === "line" ? [item.fields.title] : [],
    );
  }
}

const keyOf = ([sender, name]: Ref): string =>
  refKey({ device: hexOf(sender, 32), name: hexOf(name, 16) });
const refOfByte = ([sender, name]: Ref) => ({
  device: hexOf(sender, 32),
  name: hexOf(name, 16),
});

test("three texts of one turn are one reply, the pieces while it runs and the closing message after", () => {
  const world = new World();
  const turn = world.start();
  world.piece(turn, 0, "one");
  world.line(turn, "Read a file", "complete", 1);
  world.piece(turn, 1, "two");
  assert.deepEqual(world.drawn, ["one", "Read a file", "two"]);
  assert.equal(replies(world.thread), 1);
  world.closing(turn, ["one", "two", "three"]);
  assert.deepEqual(world.drawn, ["one", "Read a file", "two", "three"]);
  assert.equal(replies(world.thread), 1);
});

test("a turn with no closing message still shows its pieces and is one reply", () => {
  const world = new World();
  const turn = world.start();
  world.piece(turn, 0, "one");
  world.bot("ended", { ended: "failed" }, turn);
  assert.deepEqual(world.drawn, ["one"]);
  assert.equal(replies(world.thread), 1);
});

test("a person's message after the first counts, lines and notices do not", () => {
  const world = new World();
  const turn = world.start();
  world.line(turn, "Read a file", "complete");
  world.bot("text", { markdown: "A notice.", say: "notice" }, turn);
  assert.equal(replies(world.thread), 0);
  assert.equal(lastReplyWords(world.thread), undefined);
  assert.equal(showsSummary(world.thread, world.thread.root as never), true);
  world.put("prompt", ALICE, { text: "again" }, { to: BOT, thread: world.prompt });
  world.put("text", ALICE, { markdown: "and this" }, { thread: world.prompt });
  assert.equal(replies(world.thread), 2);
  assert.notEqual(lastReplyWords(world.thread), undefined);
});

test("an open line keeps the thread open after its turn closed, until a change ends it", () => {
  const world = new World();
  const turn = world.start();
  const line = world.line(turn, "Background task", "in_progress");
  world.closing(turn, ["Started."]);
  assert.equal(turnState(world.thread), "running");
  world.bot("line-change", { status: "complete" }, line, { closes: true });
  assert.equal(turnState(world.thread), "idle");
});

test("Delete on a reply to a prompt names the prompt, on one no prompt opened the turn's start", () => {
  const world = new World();
  const devices = new Set([hexOf(ALICE, 32), hexOf(BOT, 32)]);
  const turn = world.start();
  world.closing(turn, ["Done."]);
  const unprompted = world.bot("started", {}, world.prompt, { re: undefined });
  world.closing(unprompted, ["The task ended."]);
  const [first, second] = world.answers;
  assert.ok(first && second, "two replies");
  assert.deepEqual(offerForAnswer(world.thread, second, devices)?.ask.targets, [
    refOfByte(unprompted),
  ]);
  // The prompt opened the thread, so its exchange is the thread.
  assert.deepEqual(offerForAnswer(world.thread, first, devices)?.ask, {
    subject: "thread",
    channel: hexOf(CHANNEL, 32),
    targets: [refOfByte(world.prompt)],
    working: false,
  });
});

test("a prompt to a bot that was removed is ended: not running, not queued, and named", () => {
  const world = new World();
  world.start();
  const later = world.put("prompt", ALICE, { text: "again" }, { to: BOT, thread: world.prompt });
  const bot = hexOf(BOT, 32);
  world.state = setOwn(world.state, new Set([hexOf(ALICE, 32)]), new Set([bot]), new Set([bot]));
  const { thread } = world;
  assert.equal(turnState(thread), "idle");
  assert.deepEqual([...queued(thread)], []);
  // The note under the prompt says it: nothing over the summary, and no word of an interruption.
  assert.equal(unsettledNote(thread, refOfByte(world.prompt)), undefined);
  assert.equal(answered(thread, keyOf(later), () => false).state, undefined);
  const channel = world.state.channels.get(hexOf(CHANNEL, 32));
  assert.equal(channel && sessionOf(thread, channel)?.chip, "Ended");
  for (const prompt of [world.prompt, later])
    assert.equal(
      removedBot(world.message(prompt), thread, world.state),
      shownBot(bot, world.state),
    );
});

test("a prompt its bot answered before being removed stays answered", () => {
  const world = new World();
  const turn = world.start();
  world.closing(turn, ["Done."]);
  const bot = hexOf(BOT, 32);
  world.state = setOwn(world.state, new Set([hexOf(ALICE, 32)]), new Set([bot]), new Set([bot]));
  assert.equal(removedBot(world.message(world.prompt), world.thread, world.state), undefined);
  assert.equal(world.thread.prompts.get(keyOf(world.prompt)), "answered");
});

test("a line of the bot that names the opening prompt and no thread stands under that prompt", () => {
  const world = new World();
  const line = world.put("text", BOT, { say: "tell", markdown: "Not here." }, { re: world.prompt });
  const thread = world.thread;
  assert.deepEqual(
    thread.items.map((item) => item.item === "message" && item.key),
    [keyOf(line)],
  );
  const channel = world.state.channels.get(hexOf(CHANNEL, 32));
  assert.equal(channel?.timeline.length, 1, "no message of the channel");
  assert.equal(thread.settlement, "no-session");
  // A person's device cannot put a line under another's prompt.
  world.put("text", ALICE, { markdown: "me too" }, { re: world.prompt });
  assert.equal(world.thread.items.length, 1);
});

test("a word's answer under the opening prompt leaves it to the closing message to say that no session ran", () => {
  for (const [body, settlement] of [
    [{ session: false }, "no-session"],
    [{}, "session"],
  ] as const) {
    const world = new World();
    const turn = world.start();
    world.bot("text", { say: "say", markdown: "one" }, turn);
    world.bot("text", { say: "notice", markdown: "two" }, turn);
    assert.equal(world.thread.settlement, undefined, "the text alone says nothing");
    world.closing(turn, [""], body);
    assert.equal(world.thread.settlement, settlement);
  }
});

test("a turn a word ended with no text is listed in Sessions only when its end says a session ran", () => {
  for (const [body, settlement] of [
    [{ session: false }, "no-session"],
    [{}, "session"],
  ] as const) {
    const world = new World();
    const turn = world.start();
    world.bot("ended", body, turn);
    assert.equal(world.thread.settlement, settlement);
  }
});

test("a text of the bot that names the opening prompt's turn and no thread stands under that prompt", () => {
  const world = new World();
  const turn = world.start();
  const line = world.put("text", BOT, { say: "tell", markdown: "Not here." }, { re: turn });
  assert.deepEqual(
    world.thread.items.map((item) => item.item === "message" && item.key),
    [keyOf(line)],
  );
  assert.equal(world.thread.settlement, "no-session");
});

test("a scheduled run's line settles the thread as a session", () => {
  const world = new World();
  const turn = world.start();
  world.bot(
    "line",
    { at: 0, title: "Running scheduled task", status: "complete", scheduledAt: 1_700_000_000_000 },
    turn,
  );
  assert.equal(world.thread.items.length, 1);
  assert.equal(world.thread.items[0]?.item, "message", "it reads as a run");
  assert.equal(world.thread.settlement, "session");
  assert.equal(unsettledNote(world.thread, refOfByte(world.prompt)), undefined);
});

const PHONE = 4;
const BOT2 = 7;
const ASK = { at: 0, title: "Run?", request: { type: "shell", command: "ls", folder: "/a" } };
/** A header of a topic this version does not know that says it ends what it names: information, or a message. */
const LATER = { type: 3, topic: 99, closes: true };
const LATER_MESSAGE = { type: 1, topic: 99, closes: true };

const ids = (...bytes: number[]) => new Set(bytes.map((byte) => hexOf(byte, 32)));

/** The world with its devices known: alice's Mac and phone, her bot and a second one. */
const paired = () => {
  const world = new World();
  world.state = setOwn(world.state, ids(ALICE, PHONE), ids(BOT, BOT2), new Set());
  return world;
};
const removePhone = (world: World) => {
  world.state = setOwn(world.state, ids(ALICE), ids(BOT, BOT2), new Set());
};

/** A request of a turn a prompt of the phone opened. */
const asked = (world: World, request: object = ASK) => {
  const prompt = world.put("prompt", PHONE, { text: "p" }, { to: BOT, thread: world.prompt });
  return world.bot("request", request, world.start(prompt));
};
const decide = (world: World, sender: number, request: Ref, run: boolean): Ref =>
  world.put(
    "decision",
    sender,
    { answer: { type: "shell", run } },
    { to: BOT, re: request, thread: world.prompt },
  );

test("a request answered from a phone keeps what was answered once the phone is removed", () => {
  const world = paired();
  const request = asked(world);
  decide(world, PHONE, request, true);
  world.bot("outcome", { answered: true }, request);
  const before = answersOf(world.thread).get(keyOf(request));
  assert.ok(before);
  removePhone(world);
  assert.equal(world.thread.requests.get(keyOf(request))?.is, "answered");
  assert.equal(answersOf(world.thread).get(keyOf(request)), before);
});

test("a message sent anyway from a phone stays so once the phone is removed", () => {
  const world = paired();
  const request = asked(world, {
    at: 0,
    title: "Send it?",
    request: { type: "hold", link: "https://example.invalid/x" },
  });
  const card = () => world.message(request);
  world.put(
    "decision",
    PHONE,
    { answer: { type: "hold", send: true } },
    { to: BOT, re: request, thread: world.prompt },
  );
  world.bot("outcome", { answered: true }, request);
  assert.equal(sentAnyway(world.thread, card()), true);
  removePhone(world);
  assert.equal(sentAnyway(world.thread, card()), true);
});

test("a removed device's decision leaves an open request open and answers nothing yet", () => {
  const world = paired();
  const request = asked(world);
  decide(world, PHONE, request, true);
  removePhone(world);
  assert.equal(world.thread.requests.get(keyOf(request))?.is, "open");
  assert.equal(answersOf(world.thread).size, 0);
  // The Mac answers it again: that answer is on the card while it goes to the bot.
  decide(world, ALICE, request, false);
  assert.equal(world.thread.requests.get(keyOf(request))?.is, "replied");
  assert.match(answersOf(world.thread).get(keyOf(request)) ?? "", /"run":false/);
});

test("with a removed device's decision before another's, an answered request says neither", () => {
  const world = paired();
  const request = asked(world);
  decide(world, PHONE, request, true);
  decide(world, ALICE, request, false);
  world.bot("outcome", { answered: true }, request);
  assert.match(answersOf(world.thread).get(keyOf(request)) ?? "", /"run":true/);
  removePhone(world);
  assert.equal(world.thread.requests.get(keyOf(request))?.is, "answered");
  assert.equal(answersOf(world.thread).get(keyOf(request)), undefined);
});

test("a decision of a device that stays, read before a removed one's, still says what was answered", () => {
  const world = paired();
  const request = asked(world);
  decide(world, ALICE, request, false);
  decide(world, PHONE, request, true);
  world.bot("outcome", { answered: true }, request);
  removePhone(world);
  assert.match(answersOf(world.thread).get(keyOf(request)) ?? "", /"run":false/);
});

test("of a removed device's two decisions the first stands, and a withdrawn request takes none", () => {
  const world = paired();
  const twice = asked(world);
  decide(world, PHONE, twice, true);
  decide(world, PHONE, twice, false);
  world.bot("outcome", { answered: true }, twice);
  const gone = asked(world);
  decide(world, PHONE, gone, true);
  world.bot("outcome", { withdrawn: true }, gone);
  removePhone(world);
  assert.match(answersOf(world.thread).get(keyOf(twice)) ?? "", /"run":true/);
  assert.equal(answersOf(world.thread).get(keyOf(gone)), undefined);
  assert.equal(world.thread.requests.get(keyOf(gone))?.is, "withdrawn");
});

test("a decision addressed to another bot than the session's answers nothing", () => {
  const world = paired();
  const request = asked(world);
  world.put(
    "decision",
    ALICE,
    { answer: { type: "shell", run: true } },
    { to: BOT2, re: request, thread: world.prompt },
  );
  assert.equal(world.thread.requests.get(keyOf(request))?.is, "open");
  assert.equal(answersOf(world.thread).size, 0);
});

/** A panel's request of alice's to the bot, and where it stands. */
const panel = (world: World) => world.put("control", ALICE, { panel: "files" }, { to: BOT });
const standing = (world: World, control: Ref) =>
  world.state.channels.get(hexOf(CHANNEL, 32))?.panels.get(keyOf(control))?.answer;

test("a control is ended by the header of what names it or its start, read or not", () => {
  for (const [how, body, header] of [
    ["not opened", undefined, {}],
    ["of a topic it does not know", {}, LATER],
  ] as const) {
    const world = paired();
    const first = panel(world);
    world.put("not-run", BOT, body, { re: first }, header);
    // A header of an unknown topic says no reason: the end is one it cannot read.
    assert.deepEqual(
      standing(world, first),
      "type" in header ? { is: "refused", text: "" } : { is: "not-read" },
      `not-run ${how}`,
    );
    const second = panel(world);
    const start = world.put("started", BOT, {}, { re: second });
    world.put("control-answer", BOT, body, { re: start }, header);
    assert.deepEqual(standing(world, second), { is: "refused", text: "" }, `answer ${how}`);
    // The first end counts.
    world.put("control-answer", BOT, { markdown: "late" }, { re: start });
    assert.deepEqual(standing(world, second), { is: "refused", text: "" }, `answer ${how}`);
  }
});

test("a control whose start did not open gets its answer, and another bot ends none", () => {
  const world = paired();
  const control = panel(world);
  const start = world.put("started", BOT, undefined, { re: control });
  world.put("ended", BOT2, {}, { re: start }, LATER);
  assert.deepEqual(standing(world, control), { is: "started" });
  world.put("control-answer", BOT, { markdown: "No such folder." }, { re: start });
  assert.deepEqual(standing(world, control), { is: "refused", text: "No such folder." });
});

test("an item of an unknown topic with closes that names a prompt ends it", () => {
  const world = paired();
  world.bot("not-run", {}, world.prompt, {}, LATER);
  assert.equal(world.thread.prompts.get(keyOf(world.prompt)), "answered");
});

test("a closing message of an unknown topic takes the pieces with it, and the turn stays a reply", () => {
  const world = paired();
  const turn = world.start();
  world.piece(turn, 0, "half");
  world.bot("closing", {}, turn, {}, LATER_MESSAGE);
  assert.deepEqual(world.answers, []);
  assert.equal(world.thread.items.length, 1, "the row that needs a newer Pardner");
  assert.equal(replies(world.thread), 1);
  assert.equal(world.thread.prompts.get(keyOf(world.prompt)), "answered");
  // A piece that arrives after it is read by nobody.
  world.piece(turn, 0, "late");
  assert.deepEqual(world.answers, []);
});

test("a prompt that did not open keeps its turn's start", () => {
  const world = paired();
  const prompt = world.put("prompt", ALICE, undefined, { to: BOT, thread: world.prompt });
  const turn = world.start(prompt);
  world.line(turn, "Read", "complete");
  assert.equal(world.thread.turns.get(keyOf(turn))?.prompt?.name, hexOf(prompt[1], 16));
  assert.equal(world.thread.prompts.get(keyOf(prompt)), "running");
});

test("a prompt is started or not run by the bot it is addressed to alone", () => {
  const world = paired();
  const other = world.put("prompt", ALICE, { text: "two" }, { to: BOT2, thread: world.prompt });
  world.bot("not-run", {}, other);
  world.start(other);
  assert.equal(world.thread.prompts.get(keyOf(other)), "sent");
  world.put("not-run", BOT2, {}, { re: other, thread: world.prompt });
  assert.equal(world.thread.prompts.get(keyOf(other)), "not-read");
});

test("an unknown information item that ends something is no reply", () => {
  const world = paired();
  const turn = world.start();
  const request = world.bot("request", ASK, turn);
  const before = world.thread.lastReply;
  world.bot("outcome", {}, request, {}, LATER);
  assert.equal(world.thread.requests.get(keyOf(request))?.is, "withdrawn");
  assert.equal(world.thread.lastReply, before);
});

test("messages rule 2: messages of a newer form are counted apart from those that do not open", () => {
  const world = paired();
  const turn = world.start();
  world.bot("closing", {}, turn, {}, LATER_MESSAGE);
  world.bot("closing", {}, turn, {}, LATER_MESSAGE);
  world.put("text", ALICE, undefined, { thread: world.prompt });
  const counted = entries(world.thread).flatMap((e) =>
    e.is === "unreadable" ? [[e.count, e.first.body]] : [],
  );
  assert.deepEqual(counted, [
    [2, { is: "unreadable", newer: true }],
    [1, { is: "unreadable" }],
  ]);
});

test("messages rule 3: a prompt only a newer bot reads asks to update it, under the prompt", () => {
  const world = paired();
  const later = world.put("prompt", ALICE, { text: "again" }, { to: BOT, thread: world.prompt });
  const other = world.put("prompt", ALICE, { text: "more" }, { to: BOT, thread: world.prompt });
  world.bot("not-run", { why: "newer-bot" }, world.prompt);
  world.bot("not-run", { why: "newer-bot" }, later);
  world.bot("not-run", { why: "unreadable" }, other);
  const note = (prompt: Ref) => updateNote(world.message(prompt), world.thread, world.state);
  const words = `Update ${shownBot(hexOf(BOT, 32), world.state)} to use this.`;
  assert.equal(note(world.prompt), words);
  assert.equal(note(later), words);
  assert.equal(note(other), undefined);
  assert.equal(whyStopped(world.thread, keyOf(later)), undefined);
});
