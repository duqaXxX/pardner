/**
 * What the reading takes from an item's header alone, whatever its content says: what it ends, the thread it stands in and the count it
 * adds (messages design 4, 5, 6 and 8). Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { askText, askTitle } from "../../../app/pages/shared/deletion/ask.ts";
import { offerForAnswer, offerForReply } from "../../../app/pages/shared/deletion/offer.ts";
import { replies } from "../../../app/pages/shared/reading/naming.ts";
import {
  emptyReading,
  type ReadingState,
  setOwn,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import {
  answersOf,
  type Thread,
  threadState,
  turnState,
  type WorkLine,
} from "../../../app/pages/shared/reading/thread.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { TYPE } from "../../../src/protocol/table.ts";
import { linear } from "../../support/linear-time.ts";
import { CHANNEL, hexOf, messageView, type ViewOptions } from "./fixtures.ts";
import { refOf, view } from "./performance-corpus.ts";

const ALICE = 2;
const BOT = 3;
const PHONE = 4;

type Ref = [number, number];
type Row = NonNullable<ViewOptions["row"]>;

const keyOf = ([sender, name]: Ref) => hexOf(sender, 32) + hexOf(name, 16);
const ids = (devices: number[]) => new Set(devices.map((id) => hexOf(id, 32)));
const owned = (state: ReadingState, apps = [ALICE], gone: number[] = [], removed: number[] = []) =>
  setOwn(state, ids(apps), ids([BOT]), ids(gone), ids(removed));

/** A channel of alice's with one bot, one message after the other. */
class World {
  state = owned(emptyReading());
  position = 1;
  readonly prompt: Ref;

  constructor() {
    this.prompt = this.put("prompt", ALICE, { text: "go" }, { to: BOT });
  }

  /** `head` stands over the row's header: a topic this version does not know. */
  put(
    row: Row,
    sender: number,
    body: object | undefined,
    options: Partial<ViewOptions> = {},
    head: Partial<MessageView> = {},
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
    this.state = takeViews(this.state, [{ ...view, ...head }]);
    return [sender, at];
  }

  bot(
    row: Row,
    body: object | undefined,
    re: Ref | undefined,
    options: Partial<ViewOptions> = {},
    head: Partial<MessageView> = {},
  ): Ref {
    return this.put(row, BOT, body, { ...(re && { re }), thread: this.prompt, ...options }, head);
  }

  start(prompt = this.prompt): Ref {
    return this.bot("started", {}, prompt);
  }

  get channel() {
    const channel = this.state.channels.get(hexOf(CHANNEL, 32));
    assert.ok(channel, "the channel is read");
    return channel;
  }

  get thread(): Thread {
    const thread = this.channel.threads.get(keyOf(this.prompt));
    assert.ok(thread, "the thread is read");
    return thread;
  }

  get line(): WorkLine {
    const line = this.thread.items.find((item) => item.item === "line");
    assert.ok(line, "a line");
    return line;
  }

  get prompted() {
    return this.thread.prompts.get(keyOf(this.prompt));
  }
}

const REQUEST = {
  at: 0,
  title: "Run?",
  request: { type: "shell", command: "ls", folder: "/a" },
};
const LINE = { at: 0, title: "t", status: "in_progress" };

// How an item that ends something may fail to read.
const HOWS: [how: string, body: object | undefined, head: Partial<MessageView>][] = [
  ["not opened", undefined, {}],
  ["a known key that does not read", { ended: 5, status: 5, texts: 5 }, {}],
  ["a message of a topic not known", {}, { type: TYPE.message, topic: 99, closes: true }],
  ["an info item of a topic not known", {}, { type: TYPE.info, topic: 99, closes: true }],
];

for (const [how, body, head] of HOWS) {
  test(`a turn is ended by its end's header: ${how}`, () => {
    const w = new World();
    const turn = w.start();
    w.bot("ended", body, turn, {}, head);
    assert.equal(w.prompted, "answered");
  });

  test(`a request is ended by its outcome's header: ${how}`, () => {
    const w = new World();
    const turn = w.start();
    const request = w.bot("request", REQUEST, turn);
    w.bot("closing", { texts: ["x"] }, turn);
    w.bot("outcome", body, request, {}, head);
    assert.equal(w.thread.requests.get(keyOf(request))?.is, "withdrawn");
  });

  test(`a line is ended by its change's header: ${how}`, () => {
    const w = new World();
    const turn = w.start();
    const line = w.bot("line", LINE, turn);
    w.bot("closing", { texts: ["x"] }, turn);
    w.bot("line-change", body, line, { closes: true }, head);
    assert.equal(w.line.closed, true);
    assert.equal(turnState(w.thread), "idle");
  });
}

test("the first end of a line counts: a second closing change changes nothing", () => {
  const w = new World();
  const line = w.bot("line", LINE, w.start());
  w.bot("line-change", { status: "complete" }, line, { closes: true });
  w.bot("line-change", { status: "error", output: "Stopped" }, line, { closes: true });
  assert.equal(w.line.fields.status, "complete");
});

test("an item that names nothing the thread holds ends nothing", () => {
  const w = new World();
  w.start();
  w.bot("outcome", {}, [BOT, 40]);
  w.bot("line-change", { status: "complete" }, [BOT, 41], { closes: true });
  assert.equal(w.prompted, "running");
});

test("a start and a not-run count by their header, opened or not", () => {
  const started = new World();
  const turn = started.bot("started", undefined, started.prompt);
  assert.equal(started.prompted, "running");
  started.bot("closing", { texts: ["x"] }, turn);
  assert.equal(started.prompted, "answered");

  const refused = new World();
  refused.bot("not-run", undefined, refused.prompt);
  assert.equal(refused.prompted, "not-read");
});

test("an information item or a decision that does not read is no row, of the channel or of its thread", () => {
  const w = new World();
  const turn = w.start();
  const request = w.bot("request", REQUEST, turn);
  const [rows, items] = [w.channel.timeline.length, w.thread.items.length];
  w.put("channel-name", ALICE, { name: "" });
  w.bot("ended", { ended: 3 }, turn);
  w.bot("started", undefined, w.prompt);
  w.put(
    "decision",
    ALICE,
    { answer: { type: "later" } },
    { to: BOT, re: request, thread: w.prompt },
  );
  w.put("decision", ALICE, undefined, { to: BOT, re: request });
  assert.equal(w.channel.timeline.length, rows);
  assert.equal(w.thread.items.length, items);
  assert.equal(w.thread.requests.get(keyOf(request))?.is, "open", "it is answered again");
});

test("an item stands in the thread its header names, not in the one its `re` is in", () => {
  const w = new World();
  const turn = w.start();
  const two = w.put("prompt", ALICE, { text: "two" }, { to: BOT });
  const request = w.bot("request", REQUEST, turn, { thread: two });
  assert.equal(w.channel.threadOf.get(keyOf(request)), keyOf(two));
});

test("the count is the headers': a piece and a person's message that did not open", () => {
  const w = new World();
  w.bot("piece", undefined, w.start());
  assert.equal(replies(w.thread), 1);
  w.put("prompt", ALICE, undefined, { to: BOT, thread: w.prompt });
  assert.equal(replies(w.thread), 2);
});

test("a decision answers a request only from a device of the person's that is active", () => {
  const w = new World();
  w.state = owned(w.state, [ALICE, PHONE]);
  w.put("prompt", PHONE, { text: "from the phone" }, { to: BOT, thread: w.prompt });
  w.start([PHONE, w.position - 1]);
  const turn = w.start();
  const request = w.bot("request", REQUEST, turn);
  w.put(
    "decision",
    PHONE,
    { answer: { type: "shell", run: true } },
    {
      to: BOT,
      re: request,
      thread: w.prompt,
    },
  );
  assert.equal(w.thread.requests.get(keyOf(request))?.is, "replied");
  // The phone is removed before the bot takes it: the bot does nothing of it (design 5).
  w.state = owned(w.state, [ALICE], [], [PHONE]);
  assert.equal(w.thread.requests.get(keyOf(request))?.is, "open");
  w.put(
    "decision",
    ALICE,
    { answer: { type: "shell", run: false } },
    {
      to: BOT,
      re: request,
      thread: w.prompt,
    },
  );
  assert.equal(w.thread.requests.get(keyOf(request))?.is, "replied");
});

test("a removed bot's open request does not wait for the owner", () => {
  const w = new World();
  w.bot("request", REQUEST, w.start());
  w.state = owned(w.state, [ALICE], [BOT]);
  assert.equal(threadState(w.thread), "idle");
  assert.equal(turnState(w.thread), "idle");
});

test("a turn no prompt opened is known by its start: Delete on its line or request before its first text names the turn", () => {
  const w = new World();
  w.bot("closing", { texts: ["x"] }, w.start());
  const turn = w.bot("started", {}, undefined);
  w.bot("line", { at: 0, title: "t", status: "complete" }, turn);
  const ref = { device: hexOf(turn[0], 32), name: hexOf(turn[1], 16) };
  const offer = offerForReply(w.thread, ref, new Set([hexOf(BOT, 32)]));
  assert.deepEqual(offer?.ask.targets, [ref]);
});

test("a closing message that holds less than its turn wrote says so on the reply's last segment", () => {
  for (const cut of [false, true]) {
    const w = new World();
    const turn = w.start();
    w.bot("piece", { at: 0, markdown: "one" }, turn);
    w.bot("line", { at: 1, title: "t", status: "complete" }, turn);
    w.bot("piece", { at: 1, markdown: "two whole" }, turn);
    w.bot("closing", { texts: ["one", "two"], ...(cut && { cut: true }) }, turn);
    const said = w.thread.items.flatMap((item) =>
      item.item === "answer" ? [[item.markdown, item.cut]] : [],
    );
    assert.deepEqual(said, [
      ["one", undefined],
      ["two", cut || undefined],
    ]);
  }
});

test("Delete on any part of a reply no prompt opened asks about the reply, which is what it takes", () => {
  const w = new World();
  w.bot("closing", { texts: ["x"] }, w.start());
  const turn = w.bot("started", {}, undefined);
  w.bot("piece", { at: 0, markdown: "a report" }, turn);
  const ref = { device: hexOf(turn[0], 32), name: hexOf(turn[1], 16) };
  const bots = new Set([hexOf(BOT, 32)]);
  const answer = w.thread.items.findLast((item) => item.item === "answer");
  assert.ok(answer?.item === "answer");
  for (const offer of [
    offerForReply(w.thread, ref, bots),
    offerForAnswer(w.thread, answer, bots),
  ]) {
    assert.deepEqual(offer?.ask.targets, [ref]);
    assert.ok(offer);
    assert.equal(askTitle(offer.ask), "Delete this reply?");
    assert.equal(
      askText({ ...offer.ask, working: false }),
      "Everything the bot wrote in it, steps and files included, is removed from all your devices and from the relay. This cannot be undone.",
    );
  }
});

test("a thread of many closed turns is read in a time that grows with its turns, not with their square", () => {
  const turns = (size: number) => {
    const root = refOf(1, ALICE, 1);
    const views = [view({ channel: 1, position: 1, row: "prompt", to: BOT, text: { text: "go" } })];
    for (let i = 0; i < size; i++) {
      const at = 2 + i * 3;
      const bot = { channel: 1, sender: BOT, thread: root };
      views.push(
        view({
          channel: 1,
          position: at,
          row: "prompt",
          to: BOT,
          thread: root,
          text: { text: "" },
        }),
        view({ ...bot, position: at + 1, row: "started", re: refOf(1, ALICE, at), text: {} }),
        view({
          ...bot,
          position: at + 2,
          row: "closing",
          re: refOf(1, BOT, at + 1),
          text: { texts: ["done"] },
        }),
      );
    }
    return views;
  };
  const owners = owned(emptyReading());
  const read = linear(turns, (views) => takeViews(owners, views), 500);
  const [thread] = read.channels.get(hexOf(1, 32))?.threads.values() ?? [];
  assert.equal(thread?.turns.size, 500);
});

test("what a removed device answered stays on the card, with no prompt of its own in the thread", () => {
  const w = new World();
  w.state = owned(w.state, [ALICE, PHONE]);
  const request = w.bot("request", REQUEST, w.start());
  const decide = (sender: number, run: boolean) =>
    w.put(
      "decision",
      sender,
      { answer: { type: "shell", run } },
      { to: BOT, re: request, thread: w.prompt },
    );
  const answer = () => answersOf(w.thread).get(keyOf(request));
  decide(PHONE, true);
  decide(ALICE, false);
  w.bot("outcome", { answered: true }, request);
  assert.ok(answer(), "one answer stands while the phone is paired");
  // With the phone gone the card cannot tell which of the two the bot took, and never says the Mac's.
  w.state = owned(w.state, [ALICE], [], [PHONE]);
  assert.equal(w.thread.requests.get(keyOf(request))?.is, "answered");
  assert.equal(answer(), undefined);
});

test("a removed device's answer alone stays as it was read", () => {
  const w = new World();
  w.state = owned(w.state, [ALICE, PHONE]);
  const request = w.bot("request", REQUEST, w.start());
  w.put(
    "decision",
    PHONE,
    { answer: { type: "shell", run: true } },
    { to: BOT, re: request, thread: w.prompt },
  );
  w.bot("outcome", { answered: true }, request);
  const before = answersOf(w.thread).get(keyOf(request));
  assert.ok(before, "answered by the phone");
  w.state = owned(w.state, [ALICE], [], [PHONE]);
  assert.equal(answersOf(w.thread).get(keyOf(request)), before);
});
