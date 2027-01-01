/**
 * The message window, followed by the main process (new thread window design, section 4): a composer asks `composer:start`, the window's
 * Send holds the draft and sends it with the window's choice, and Cancel changes nothing. The store is the real one over a link whose
 * answers the test gives; the windows are a fake that answers what `window:open` of the form would.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HELD_FIRST, type Outgoing, TOO_LONG } from "../../../app/composer-rules.ts";
import type { Content, PlaceRef, Results, StartChoice } from "../../../app/host-interface.ts";
import { createDrafts, type Drafts } from "../../../app/main/composer-drafts.ts";
import { createStarts } from "../../../app/main/composer-start.ts";
import type { Sender } from "../../../app/main/router.ts";
import { MAX_CONTENT } from "../../../app/message-content.ts";

const ID = "ab".repeat(32);
const BOT = "cd".repeat(32);
const OTHER = "ef".repeat(32);
const CHANNEL = { channel: ID };
const PANEL = { channel: ID, panel: true };
const THREAD = { channel: ID, thread: `${BOT}${"01".repeat(16)}` };
const COMPOSER: Sender = { id: 2, kind: "composer", binding: null };
const MAIN: Sender = { id: 1, kind: "main", binding: null };
const CHOICE: StartChoice = { model: "opus", effort: "high", mode: "plan" };
const ITEM = { is: "path", path: "/w/a.ts" } as const;

type Answer = Results["window:open"];
type Written = Extract<Outgoing, { is: "text" | "prompt" }>;

/** The real store and start flow over a link and windows the test answers for. */
function rig(answers: Answer[] = [{ is: "opened" }]) {
  const sent: Written[] = [];
  const opened: Content[] = [];
  // Every window the app closes, in order: the composer's own (by place) and the form's (by id).
  const closed: (PlaceRef | number)[] = [];
  const drafts = createDrafts({
    router: { deliverTo: () => {} },
    send: async (_from, message) => {
      sent.push(message as Written);
      return { is: "queued", name: "n1" };
    },
    windowOpen: () => true,
    closeWindow: (place) => void closed.push(place),
  });
  // The form window the fake has open: a window's id is the sender's.
  let next = 100;
  let current: number | undefined;
  let of: string | undefined;
  const starts = createStarts({
    drafts,
    windows: {
      open: async (content) => {
        opened.push(content);
        const form =
          content.kind === "form" && content.form.is === "start" ? content.form : undefined;
        const asked = `${form?.channel}/${form?.bot}`;
        if (current !== undefined && asked === of) return { is: "busy" };
        const answer = answers.shift();
        if (answer?.is === "opened") [current, of] = [++next, asked];
        return answer;
      },
      startWindow: () => current,
      close: (id) => void closed.push(id),
    },
  });
  const form = (id = current as number): Sender => ({ id, kind: "form", binding: { channel: ID } });
  return { drafts, starts, sent, opened, closed, form, end: () => (current = undefined) };
}

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const stateOf = (drafts: Drafts, place: PlaceRef = CHANNEL) => drafts.draft(COMPOSER, { place });
function typed(drafts: Drafts, place: PlaceRef, text: string, label?: string) {
  const { generation } = stateOf(drafts, place);
  const answer = drafts.set(COMPOSER, {
    place,
    generation,
    text,
    ...(label && { label }),
  });
  assert.equal(answer.kept, true);
}
const file = (drafts: Drafts, place: PlaceRef, name: string, more = {}) =>
  drafts.attach(COMPOSER, {
    place,
    name,
    type: "text/plain",
    bytes: new Uint8Array([1, 2, 3]),
    ...more,
  });
const ask = (r: ReturnType<typeof rig>, place: PlaceRef = CHANNEL, bot = BOT) =>
  r.starts.ask(COMPOSER, { place, bot });

test("the ask opens the message window of the place's channel and bot, and answers what the window did", async () => {
  const r = rig([{ is: "opened" }]);
  assert.deepEqual(await ask(r), { is: "opened" });
  assert.deepEqual(r.opened, [{ kind: "form", form: { is: "start", channel: ID, bot: BOT } }]);
  assert.equal(
    await rig([undefined]).starts.ask(COMPOSER, { place: CHANNEL, bot: BOT }),
    undefined,
  );
});

test("a place with a thread is refused: a thread's message opens no thread", async () => {
  await assert.rejects(ask(rig(), THREAD), /refused: composer:start/);
});

/** A thread's draft with a text and an item ticked from a list of `BOT`'s. */
function ticked(drafts: Drafts, text = "fix it") {
  drafts.tick(MAIN, { place: THREAD, source: { bot: BOT }, item: ITEM, on: true });
  typed(drafts, THREAD, text);
}

test("a thread's composer that asks for a new thread has the window send its draft as a prompt to the ticked items' bot", async () => {
  const r = rig();
  ticked(r.drafts);
  assert.deepEqual(await r.starts.ask(COMPOSER, { place: THREAD, bot: BOT, newThread: true }), {
    is: "opened",
  });
  assert.deepEqual(r.opened, [{ kind: "form", form: { is: "start", channel: ID, bot: BOT } }]);
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "sent" });
  await turn();
  const [message] = r.sent as Extract<Written, { is: "prompt" }>[];
  assert.deepEqual(
    [message?.is, message?.bot, message?.thread, message?.text, message?.start],
    ["prompt", BOT, undefined, "fix it\n\nFiles: /w/a.ts", CHOICE],
  );
  const state = stateOf(r.drafts, THREAD);
  assert.deepEqual([state.text, state.refs, state.held], ["", undefined, undefined]);
  assert.deepEqual(
    state.entries.map((entry) => [entry.label, entry.elsewhere]),
    [[BOT, true]],
  );
});

test("a thread's draft whose items were unticked under the open window sends nothing", async () => {
  const r = rig();
  ticked(r.drafts);
  await r.starts.ask(COMPOSER, { place: THREAD, bot: BOT, newThread: true });
  r.drafts.tick(MAIN, { place: THREAD, source: { bot: BOT }, item: ITEM, on: false });
  assert.deepEqual(
    r.starts.send(r.form(), {}),
    { is: "no-items" },
    "a thread's draft names no one",
  );
  // Another bot's items in their place are none of this bot's either.
  r.drafts.tick(MAIN, { place: THREAD, source: { bot: OTHER }, item: ITEM, on: true });
  assert.deepEqual(r.starts.send(r.form(), {}), { is: "no-items" });
  assert.equal(r.sent.length, 0);
});

test("a thread's message the send's check refuses at the window goes back to the thread's draft with no mention", async () => {
  const r = rig();
  ticked(r.drafts);
  await r.starts.ask(COMPOSER, { place: THREAD, bot: BOT, newThread: true });
  assert.deepEqual(
    r.starts.send(r.form(), { choice: { ...CHOICE, model: "x".repeat(MAX_CONTENT) } }).is,
    "refused",
  );
  const state = stateOf(r.drafts, THREAD);
  assert.deepEqual([state.text, state.label], ["fix it", undefined]);
});

test("the ask of the open window of this channel and bot raises it, and the window then sends the draft of the composer that asked last", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "from the channel", BOT);
  typed(r.drafts, PANEL, "from the panel", BOT);
  assert.deepEqual(await ask(r), { is: "opened" });
  assert.deepEqual(await ask(r), { is: "starting" }, "the same composer again");
  assert.deepEqual(await ask(r, PANEL), { is: "starting" }, "a panel's composer");
  assert.deepEqual(r.starts.send(r.form(), {}), { is: "sent" });
  assert.deepEqual(r.closed.at(0), PANEL);
});

test("Send holds the draft and sends it as the composer's own prompt with the choice, the files and the text, and closes both windows", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "fix it", BOT);
  file(r.drafts, CHANNEL, "a.txt");
  await ask(r);
  const window = r.form();
  assert.deepEqual(r.starts.send(window, { choice: CHOICE }), { is: "sent" });
  await turn();
  assert.equal(r.sent.length, 1);
  const [message] = r.sent as Extract<Written, { is: "prompt" }>[];
  assert.equal(message?.is, "prompt");
  assert.equal(message?.bot, BOT);
  assert.equal(message?.text, "fix it");
  assert.deepEqual(message?.start, CHOICE);
  assert.deepEqual(
    message?.files.map((f) => f.name),
    ["a.txt"],
  );
  const state = stateOf(r.drafts);
  assert.equal(state.text, "");
  assert.equal(state.held, undefined);
  assert.deepEqual(
    state.entries.map((e) => [e.text, e.label, e.phase]),
    [["fix it", BOT, "queued"]],
  );
  // The composer's window is closed by the send of the held message, the `Send Message` window by the flow, each once.
  assert.deepEqual(r.closed, [CHANNEL, window.id]);
});

test("Send of a window that chose nothing sends a prompt with no start", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "fix it", BOT);
  await ask(r);
  assert.deepEqual(r.starts.send(r.form(), {}), { is: "sent" });
  await turn();
  assert.equal(r.sent.length, 1);
  assert.equal("start" in (r.sent[0] as object), false);
});

test("an image goes with the message in the list's order, the text as typed", async () => {
  const r = rig();
  file(r.drafts, CHANNEL, "shot.png", { type: "image/png" });
  typed(r.drafts, CHANNEL, "look here", BOT);
  await ask(r);
  r.starts.send(r.form(), { choice: CHOICE });
  await turn();
  const [message] = r.sent as Extract<Written, { is: "prompt" }>[];
  assert.equal(message?.text, "look here");
  assert.deepEqual(message?.images, [{ name: "shot.png" }]);
});

test("a panel's place has its own draft and window flow", async () => {
  const r = rig();
  typed(r.drafts, PANEL, "from the panel", BOT);
  typed(r.drafts, CHANNEL, "the channel's", OTHER);
  await ask(r, PANEL);
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "sent" });
  await turn();
  assert.equal(r.sent[0]?.text, "from the panel");
  assert.equal(stateOf(r.drafts).text, "the channel's", "the channel's draft was not touched");
  assert.deepEqual(r.closed, [PANEL, 101]);
});

test("a start:send from any window but the followed one is refused, and sends nothing", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "fix it", BOT);
  await ask(r);
  for (const from of [r.form(999), COMPOSER, MAIN])
    assert.throws(() => r.starts.send(from, { choice: CHOICE }), /refused: start:send/);
  await turn();
  assert.deepEqual(r.sent, []);
  assert.equal(stateOf(r.drafts).text, "fix it");
});

test("a start:send with no window followed is refused, also from the window that was sent from before", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "fix it", BOT);
  assert.throws(() => r.starts.send(r.form(100), {}), /refused: start:send/);
  await ask(r);
  const window = r.form();
  r.starts.send(window, {});
  assert.throws(() => r.starts.send(window, {}), /refused: start:send/, "a second Send");
  await turn();
  assert.equal(r.sent.length, 1);
});

test("Cancel, Escape and the traffic lights end the window and change no draft", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "keep this", BOT);
  file(r.drafts, CHANNEL, "a.txt");
  const before = stateOf(r.drafts);
  await ask(r);
  const window = r.form();
  r.starts.closed(window.id);
  assert.deepEqual(stateOf(r.drafts), before);
  assert.equal(r.drafts.stats().files, 1);
  assert.throws(() => r.starts.send(window, { choice: CHOICE }), /refused: start:send/);
  await turn();
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.closed, []);
});

test("the closing of another window is not the flow's", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "fix it", BOT);
  await ask(r);
  r.starts.closed(55);
  assert.deepEqual(r.starts.send(r.form(), {}), { is: "sent" });
});

test("a label gone from the draft sends nothing, says so, and leaves the window followed until the label is back", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "fix it", BOT);
  await ask(r);
  typed(r.drafts, CHANNEL, "fix it", OTHER);
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "no-mention" });
  typed(r.drafts, CHANNEL, "fix it");
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "no-mention" });
  await turn();
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.closed, []);
  assert.equal(stateOf(r.drafts).held, undefined);
  typed(r.drafts, CHANNEL, "fix it", BOT);
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "sent" });
});

test("a draft with nothing to send says so and leaves the draft and the window", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "fix it", BOT);
  await ask(r);
  typed(r.drafts, CHANNEL, "  \n ", BOT);
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "no-message" });
  assert.equal(stateOf(r.drafts).label, BOT);
  assert.equal(stateOf(r.drafts).held, undefined);
  await turn();
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.closed, []);
});

// The longest text a prompt with no start takes: the content is this and the text's own bytes.
const LONGEST = MAX_CONTENT - '{"beside":true,"text":""}'.length;

/** Send answers that the message is too long, and leaves the draft, its label and both windows as they are. */
function refusedAsTooLong(r: ReturnType<typeof rig>, text: string) {
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), {
    is: "refused",
    line: TOO_LONG,
  });
  const state = stateOf(r.drafts);
  assert.deepEqual([state.text === text, state.label, state.held], [true, BOT, undefined]);
  assert.deepEqual(r.closed, []);
}

test("a message that fits alone and not with its thread's start is too long, and stays in the draft", async () => {
  const r = rig();
  const text = "x".repeat(LONGEST);
  typed(r.drafts, CHANNEL, text, BOT);
  await ask(r);
  refusedAsTooLong(r, text);
  await turn();
  assert.deepEqual(r.sent, []);
  // The window is still followed, and the same draft goes with no start.
  assert.deepEqual(r.starts.send(r.form(), {}), { is: "sent" });
});

test("a draft that grew past the limit while the window was open is too long, not gone", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "fix it", BOT);
  await ask(r);
  const text = "x".repeat(LONGEST + 1);
  typed(r.drafts, CHANNEL, text, BOT);
  refusedAsTooLong(r, text);
  await turn();
  assert.deepEqual(r.sent, []);
});

test("a draft edited into a word or a shell command sends nothing, holds nothing and leaves the window, which says so", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "fix it", BOT);
  await ask(r);
  for (const text of ["/model x", " /status", "!ls", "!"]) {
    typed(r.drafts, CHANNEL, text, BOT);
    assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "now-command" }, text);
    assert.equal(stateOf(r.drafts).held, undefined, text);
    assert.equal(stateOf(r.drafts).text, text, "the draft stays as it was");
  }
  await turn();
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.closed, []);
  // Edited back to a prompt, the same window sends it.
  typed(r.drafts, CHANNEL, "/ model x", BOT);
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "sent" });
  await turn();
  assert.equal((r.sent as Written[])[0]?.text, "/ model x");
});

test("a draft with a file opens a thread whatever its text: the bot reads it literally", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "/model x", BOT);
  file(r.drafts, CHANNEL, "a.txt");
  await ask(r);
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "sent" });
  await turn();
  assert.equal(r.sent[0]?.text, "/model x");
  assert.deepEqual(
    (r.sent[0] as Extract<Written, { is: "prompt" }>).files.map((f) => f.name),
    ["a.txt"],
  );
});

test("a message held before is not sent with this start: the window says what the new one waits for", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "older", BOT);
  r.drafts.hold(CHANNEL, BOT);
  typed(r.drafts, CHANNEL, "newer", BOT);
  await ask(r);
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), {
    is: "refused",
    line: HELD_FIRST,
  });
  typed(r.drafts, CHANNEL, " ", BOT);
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "no-message" });
  typed(r.drafts, CHANNEL, "newer", BOT);
  await turn();
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.closed, []);
  assert.equal(stateOf(r.drafts).text, "newer");
});

test("a message given back into a draft with pictures of its own says there are too many", async () => {
  const r = rig();
  const pictures = (count: number, of: string) => {
    for (let i = 0; i < count; i++)
      assert.equal(file(r.drafts, CHANNEL, `${of}${i}.png`, { type: "image/png" }).is, "attached");
  };
  typed(r.drafts, CHANNEL, "older", BOT);
  pictures(6, "a");
  r.drafts.hold(CHANNEL, BOT);
  typed(r.drafts, CHANNEL, "newer", BOT);
  pictures(6, "b");
  await ask(r);
  r.drafts.putBack(CHANNEL);
  const answer = r.starts.send(r.form(), { choice: CHOICE });
  assert.match(answer.is === "refused" ? answer.line : answer.is, /images/);
  assert.equal(stateOf(r.drafts).files.length, 12);
  await turn();
  assert.deepEqual(r.sent, []);
});

test("a choice the content would not take is refused at the window before the hold: both windows stay open and the draft as it was", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "fix it", BOT);
  await ask(r);
  // A choice that the router would have refused: the field table refuses the prompt's content too.
  const choice = { ...CHOICE, model: "" };
  assert.deepEqual(r.starts.send(r.form(), { choice }), {
    is: "refused",
    line: "This message cannot be sent.",
  });
  await turn();
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.closed, []);
  const state = stateOf(r.drafts);
  assert.deepEqual([state.text, state.label, state.held], ["fix it", BOT, undefined]);
  // The window is still followed: a good choice sends the same message.
  assert.deepEqual(r.starts.send(r.form(), { choice: CHOICE }), { is: "sent" });
  await turn();
  assert.equal((r.sent as Written[])[0]?.text, "fix it");
});

test("the draft edited while the window is open is sent as it is then", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "first", BOT);
  await ask(r);
  typed(r.drafts, CHANNEL, "first and then more", BOT);
  r.starts.send(r.form(), { choice: CHOICE });
  await turn();
  assert.equal(r.sent[0]?.text, "first and then more");
});

test("a window that ended while its page loaded is followed by no one", async () => {
  const sent: Written[] = [];
  const drafts = createDrafts({
    router: { deliverTo: () => {} },
    send: async (_from, message) => {
      sent.push(message as Written);
      return { is: "queued", name: "n" };
    },
  });
  const starts = createStarts({
    drafts,
    windows: {
      open: async () => ({ is: "opened" }),
      startWindow: () => undefined,
      close: () => {},
    },
  });
  typed(drafts, CHANNEL, "fix it", BOT);
  assert.deepEqual(await starts.ask(COMPOSER, { place: CHANNEL, bot: BOT }), { is: "opened" });
  assert.throws(
    () => starts.send({ id: 101, kind: "form", binding: { channel: ID } }, {}),
    /refused: start:send/,
  );
  assert.deepEqual(sent, []);
});

test("a send that the link fails gives the text back, as any send does", async () => {
  const drafts = createDrafts({
    router: { deliverTo: () => {} },
    send: async () => ({ is: "refused", why: "not-ready" }),
  });
  const starts = createStarts({
    drafts,
    windows: {
      open: async () => ({ is: "opened" }),
      startWindow: () => 101,
      close: () => {},
    },
  });
  typed(drafts, CHANNEL, "fix it", BOT);
  await starts.ask(COMPOSER, { place: CHANNEL, bot: BOT });
  assert.deepEqual(starts.send({ id: 101, kind: "form", binding: { channel: ID } }, {}), {
    is: "sent",
  });
  await turn();
  await turn();
  const state = stateOf(drafts);
  assert.equal(state.text, "fix it");
  assert.equal(state.label, BOT);
});

test("a second ask of the same place and bot while its window loads is starting, another place's is busy", async () => {
  const drafts = createDrafts({
    router: { deliverTo: () => {} },
    send: async () => ({ is: "queued", name: "n" }),
  });
  let loaded!: () => void;
  let open = false;
  const starts = createStarts({
    drafts,
    windows: {
      open: async () => {
        if (open) return { is: "busy" };
        open = true;
        await new Promise<void>((resolve) => (loaded = resolve));
        return { is: "opened" };
      },
      startWindow: () => (open ? 101 : undefined),
      close: () => {},
    },
  });
  typed(drafts, CHANNEL, "fix it", BOT);
  typed(drafts, PANEL, "from the panel", BOT);
  const first = starts.ask(COMPOSER, { place: CHANNEL, bot: BOT });
  assert.deepEqual(await starts.ask(COMPOSER, { place: PANEL, bot: BOT }), { is: "starting" });
  loaded();
  assert.deepEqual(await first, { is: "opened" });
  // The later ask is the one followed: the window sends the panel's draft, and the first answer does not take that back.
  assert.deepEqual(starts.send({ id: 101, kind: "form", binding: { channel: ID } }, {}), {
    is: "sent",
  });
  assert.equal(stateOf(drafts).text, "fix it");
});
