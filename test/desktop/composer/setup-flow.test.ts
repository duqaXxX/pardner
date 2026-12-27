/**
 * The first mention of a bot not set up, done by the main process (P7 plan 5.6):
 * the page asks `composer:setup`, the set-up window's steps arrive, and the message is held at `started`,
 * sent at `done` and put back at `failed` and `closed`. The store is the real one over a link whose answers the test gives; the windows are
 * a fake that answers what `window:open` of a set-up would.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Outgoing } from "../../../app/composer-rules.ts";
import type { Content, DraftState, Results, Sent } from "../../../app/host-interface.ts";
import { createDrafts, type Drafts } from "../../../app/main/composer-drafts.ts";
import { createSetups } from "../../../app/main/composer-setup.ts";
import type { Sender } from "../../../app/main/router.ts";

const ID = "ab".repeat(32);
const BOT = "cd".repeat(32);
const OTHER = "ef".repeat(32);
const CHANNEL = { channel: ID };
const PANEL = { channel: ID, panel: true };
const THREAD = { channel: ID, thread: `${BOT}${"01".repeat(16)}` };
const MAIN: Sender = { id: 1, kind: "main", binding: null };
const FORM: Sender = { id: 5, kind: "form", binding: { channel: ID, bot: BOT } };

type Answer = Results["window:open"];
type Written = Extract<Outgoing, { is: "text" | "prompt" }>;

/** The real store and set-up flow over a link and windows the test answers for. */
function rig(
  answers: Answer[] = [{ is: "opened" }],
  whileOpening?: (r: { close(): void }) => void,
) {
  const sent: Written[] = [];
  const opened: Content[] = [];
  const replies: Sent[] = [];
  const told: DraftState[] = [];
  const drafts = createDrafts({
    router: {
      deliverTo: (_id, _event, changed) => void told.push((changed as { state: DraftState }).state),
    },
    send: async (_from, message) => {
      sent.push(message as Written);
      return replies.shift() ?? { is: "queued", name: "n1" };
    },
  });
  // The form window the fake has open (the one of an `opened` answer, or one `show` makes) and the last that was: a window's id is its steps'.
  let next = 100;
  let current: number | undefined;
  let last = 0;
  const show = () => {
    current = last = ++next;
    return last;
  };
  // A window that ends: its closing is told with its id, and no window is open.
  const close = () => {
    const id = current;
    current = undefined;
    if (id !== undefined) setups.step(id, "closed");
  };
  const setups = createSetups({
    drafts,
    windows: {
      open: async (content) => {
        opened.push(content);
        const answer = answers.shift();
        if (answer?.is === "opened") show();
        whileOpening?.({ close });
        return answer;
      },
      setupWindow: () => current,
    },
  });
  return { drafts, setups, sent, opened, replies, told, show, close, last: () => last };
}

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const stateOf = (drafts: Drafts, place = CHANNEL) => drafts.draft(MAIN, { place });
function typed(
  drafts: Drafts,
  place: { channel: string; thread?: string; panel?: boolean },
  text: string,
  label?: string,
) {
  const { generation } = stateOf(drafts, place);
  const answer = drafts.set(MAIN, { place, generation, text, ...(label && { label }) });
  assert.equal(answer.kept, true);
}
const file = (drafts: Drafts, place: { channel: string }, name: string, more = {}) => {
  const answer = drafts.attach(MAIN, {
    place,
    name,
    type: "text/plain",
    bytes: new Uint8Array([1, 2, 3]),
    ...more,
  });
  assert.equal(answer.is, "attached");
  return answer;
};
const ask = (r: ReturnType<typeof rig>, place = CHANNEL, bot = BOT) =>
  r.setups.ask(MAIN, { place, bot });
const step = (
  r: ReturnType<typeof rig>,
  what: "started" | "done" | "failed" | "closed",
  window = r.last(),
) => r.setups.step(window, what);

test("the ask opens the first set-up of the bot in the place's channel and answers what the window did", async () => {
  for (const answer of ["opened", "setting-up", "busy"] as const) {
    const r = rig([{ is: answer }]);
    assert.deepEqual(await ask(r), { is: answer });
    assert.deepEqual(r.opened, [
      { kind: "form", form: { is: "setup", channel: ID, bot: BOT, mode: "first" } },
    ]);
  }
});

test("a thread's message to a new thread waits for the set-up, comes back to the thread's draft with no mention, and goes as a prompt at done", async () => {
  const r = rig();
  r.drafts.tick(MAIN, {
    place: THREAD,
    source: { bot: BOT },
    item: { is: "path", path: "/w/a.ts" },
    on: true,
  });
  typed(r.drafts, THREAD, "fix it");
  await assert.rejects(r.setups.ask(MAIN, { place: THREAD, bot: BOT }), /refused: composer:setup/);
  await r.setups.ask(MAIN, { place: THREAD, bot: BOT, newThread: true });
  r.setups.step(r.last(), "started");
  assert.equal(stateOf(r.drafts, THREAD).text, "");
  // An item ticked while the message is held stays with the ones it comes back to.
  r.drafts.tick(MAIN, {
    place: THREAD,
    source: { bot: BOT },
    item: { is: "path", path: "/w/b.ts" },
    on: true,
  });
  r.setups.step(r.last(), "failed");
  const back = stateOf(r.drafts, THREAD);
  // The items come back as items, which tell the bot of a retry.
  assert.deepEqual(
    [back.text, back.label, back.refs?.items.map((item) => item.is === "path" && item.path)],
    ["fix it", undefined, ["/w/a.ts", "/w/b.ts"]],
  );
  r.setups.step(r.last(), "started");
  r.setups.step(r.last(), "done");
  await turn();
  const [message] = r.sent as Extract<Written, { is: "prompt" }>[];
  assert.deepEqual(
    [message?.is, message?.bot, message?.thread, message?.text],
    ["prompt", BOT, undefined, "fix it\n\nFiles: /w/a.ts, /w/b.ts"],
  );
});

test("started takes the text, the label and the files out of the draft, and the draft is empty and a new generation", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "hello bot", BOT);
  file(r.drafts, CHANNEL, "a.txt");
  const before = stateOf(r.drafts);
  await ask(r);
  step(r, "started");
  const after = stateOf(r.drafts);
  assert.equal(after.text, "");
  assert.equal(after.label, undefined);
  assert.deepEqual(after.files, []);
  assert.equal(after.held, true);
  assert.notEqual(after.generation, before.generation);
  assert.equal(r.drafts.stats().files, 1, "the file is still held, by the held message");
});

test("done sends the held message as a prompt with its own files, not the new draft's, and the held bytes then go", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "hello bot", BOT);
  file(r.drafts, CHANNEL, "a.txt");
  await ask(r);
  step(r, "started");
  typed(r.drafts, CHANNEL, "typed meanwhile", OTHER);
  file(r.drafts, CHANNEL, "b.txt");
  step(r, "done");
  await turn();
  assert.equal(r.sent.length, 1);
  const [message] = r.sent;
  assert.equal(message?.is, "prompt");
  assert.equal(message?.channel, ID);
  assert.equal((message as { bot: string }).bot, BOT);
  assert.equal(message?.text, "hello bot");
  assert.deepEqual(
    message?.files?.map((f) => [f.name, f.type, [...f.bytes]]),
    [["a.txt", "text/plain", [1, 2, 3]]],
  );
  const state = stateOf(r.drafts);
  assert.equal(state.text, "typed meanwhile", "what was typed after started stays in the draft");
  assert.equal(state.label, OTHER);
  assert.equal(state.held, undefined);
  assert.deepEqual(
    state.entries.map((e) => [e.text, e.label, e.phase]),
    [["hello bot", BOT, "queued"]],
  );
  assert.equal(r.drafts.stats().files, 1, "only the new draft's file is held now");
});

test("a held message with an image goes with the image in the list's order, the text as typed", async () => {
  const r = rig();
  const answer = file(r.drafts, CHANNEL, "shot.png", { type: "image/png" });
  typed(r.drafts, CHANNEL, "look here", BOT);
  await ask(r);
  step(r, "started");
  step(r, "done");
  await turn();
  const [message] = r.sent as Extract<Written, { is: "prompt" }>[];
  assert.equal(message?.text, "look here");
  assert.deepEqual(message?.images, [{ name: "shot.png" }]);
  assert.equal(message?.files.length, 1);
  assert.ok(answer.is === "attached");
});

test("failed puts the message back as it was into an empty draft, and a later started holds it again (a retry)", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "hello bot", BOT);
  file(r.drafts, CHANNEL, "a.txt");
  await ask(r);
  step(r, "started");
  step(r, "failed");
  const back = stateOf(r.drafts);
  assert.equal(back.text, "hello bot");
  assert.equal(back.label, BOT);
  assert.deepEqual(
    back.files.map((f) => f.name),
    ["a.txt"],
  );
  assert.equal(back.held, undefined);
  step(r, "started");
  assert.equal(stateOf(r.drafts).text, "");
  step(r, "done");
  await turn();
  assert.equal(r.sent.length, 1, "one prompt for the whole flow");
  assert.equal(r.sent[0]?.text, "hello bot");
});

test("a put back joins what was typed since: the held text first, a blank line, the files added, the held label wins", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "first", BOT);
  file(r.drafts, CHANNEL, "a.txt");
  await ask(r);
  step(r, "started");
  typed(r.drafts, CHANNEL, "second", OTHER);
  file(r.drafts, CHANNEL, "b.txt");
  step(r, "failed");
  const back = stateOf(r.drafts);
  assert.equal(back.text, "first\n\nsecond");
  assert.equal(back.label, BOT);
  assert.deepEqual(
    back.files.map((f) => f.name),
    ["a.txt", "b.txt"],
  );
});

test("a put back into a blank draft takes the held text whole, and a blank held text leaves the typed one", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "held", BOT);
  await ask(r);
  step(r, "started");
  typed(r.drafts, CHANNEL, "  \n ");
  step(r, "failed");
  assert.equal(stateOf(r.drafts).text, "held");
  // A held message of a file alone: its blank text yields to what was typed.
  const q = rig();
  file(q.drafts, CHANNEL, "a.txt");
  typed(q.drafts, CHANNEL, "", BOT);
  await ask(q);
  step(q, "started");
  assert.equal(stateOf(q.drafts).held, true);
  typed(q.drafts, CHANNEL, "typed");
  step(q, "failed");
  assert.equal(stateOf(q.drafts).text, "typed");
  assert.equal(stateOf(q.drafts).label, BOT);
});

test("closed before done puts the message back, and nothing is sent when done never came", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "hello bot", BOT);
  await ask(r);
  step(r, "started");
  step(r, "closed");
  assert.equal(stateOf(r.drafts).text, "hello bot");
  assert.equal(stateOf(r.drafts).label, BOT);
  step(r, "done");
  await turn();
  assert.deepEqual(r.sent, [], "the flow is over: a late done finds nothing held");
});

test("closed after done changes nothing, and a second done sends nothing more", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "hello bot", BOT);
  await ask(r);
  step(r, "started");
  step(r, "done");
  step(r, "closed");
  step(r, "done");
  await turn();
  assert.equal(r.sent.length, 1);
  assert.equal(stateOf(r.drafts).text, "");
});

test("a draft that is not labelled for the bot, or has nothing to send, is not held", async () => {
  for (const [what, label] of [
    ["another bot's label", OTHER],
    ["no label", undefined],
  ] as const) {
    const r = rig();
    typed(r.drafts, CHANNEL, "x", label);
    await ask(r);
    step(r, "started");
    assert.equal(stateOf(r.drafts).text, "x", what);
    assert.equal(stateOf(r.drafts).held, undefined, what);
    step(r, "done");
    await turn();
    assert.deepEqual(r.sent, [], what);
  }
  // A label and blank text: nothing to send.
  for (const text of ["", "  \n"]) {
    const r = rig();
    typed(r.drafts, CHANNEL, text, BOT);
    await ask(r);
    step(r, "started");
    assert.equal(stateOf(r.drafts).held, undefined, JSON.stringify(text));
    assert.equal(stateOf(r.drafts).label, BOT);
  }
});

test("a draft re-addressed to another bot after the ask is not held, and its own message stays", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "for the first", BOT);
  await ask(r);
  typed(r.drafts, CHANNEL, "for the second", OTHER);
  step(r, "started");
  assert.equal(stateOf(r.drafts).text, "for the second");
  step(r, "done");
  await turn();
  assert.deepEqual(r.sent, []);
});

test("the draft changed while held: the held message goes with its own text, and the new one is not sent", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "held text", BOT);
  await ask(r);
  step(r, "started");
  typed(r.drafts, CHANNEL, "edited", BOT);
  step(r, "done");
  await turn();
  assert.deepEqual(
    r.sent.map((m) => m.text),
    ["held text"],
  );
  assert.equal(stateOf(r.drafts).text, "edited");
});

test("a failed send of the held message gives its text back into an empty draft, as any call that queued nothing", async () => {
  const r = rig();
  r.replies.push({ is: "refused", why: "bad-input" });
  typed(r.drafts, CHANNEL, "hello bot", BOT);
  await ask(r);
  step(r, "started");
  step(r, "done");
  await turn();
  assert.equal(stateOf(r.drafts).text, "hello bot");
  assert.equal(stateOf(r.drafts).entries[0]?.phase, "failed");
});

test("the second ask answers setting-up and holds nothing: its message stays and done sends nothing for it", async () => {
  const r = rig([{ is: "opened" }, { is: "setting-up" }]);
  typed(r.drafts, CHANNEL, "from the channel", BOT);
  typed(r.drafts, PANEL, "from the panel", BOT);
  assert.deepEqual(await ask(r, CHANNEL), { is: "opened" });
  assert.deepEqual(await ask(r, PANEL), { is: "setting-up" });
  step(r, "started");
  assert.equal(stateOf(r.drafts, CHANNEL).held, true);
  assert.equal(stateOf(r.drafts, PANEL).text, "from the panel");
  step(r, "done");
  await turn();
  assert.deepEqual(
    r.sent.map((m) => m.text),
    ["from the channel"],
  );
  assert.equal(stateOf(r.drafts, PANEL).text, "from the panel");
});

test("a busy answer records nothing: the steps of a window nobody asked for hold nothing", async () => {
  const r = rig([{ is: "busy" }]);
  typed(r.drafts, CHANNEL, "x", BOT);
  await ask(r);
  step(r, "started");
  assert.equal(stateOf(r.drafts).held, undefined);
});

test("the panel's composer holds its own message, and the channel's draft is left", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "channel", BOT);
  typed(r.drafts, PANEL, "panel", BOT);
  await ask(r, PANEL);
  step(r, "started");
  assert.equal(stateOf(r.drafts, PANEL).held, true);
  assert.equal(stateOf(r.drafts, CHANNEL).text, "channel");
  step(r, "done");
  await turn();
  assert.deepEqual(
    r.sent.map((m) => m.text),
    ["panel"],
  );
});

test("a set-up opened by another window follows the same rule for the channel's own composer", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "from settings", BOT);
  typed(r.drafts, PANEL, "panel", BOT);
  r.show();
  r.setups.opened(FORM, ID, BOT);
  step(r, "started");
  assert.equal(stateOf(r.drafts, CHANNEL).held, true);
  assert.equal(stateOf(r.drafts, PANEL).text, "panel");
  step(r, "closed");
  assert.equal(stateOf(r.drafts, CHANNEL).text, "from settings");
});

test("the steps and the closing of another window are not this flow's", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "x", BOT);
  await ask(r);
  const mine = r.last();
  r.setups.step(mine + 1, "started");
  r.setups.step(mine + 1, "closed");
  assert.equal(stateOf(r.drafts).held, undefined);
  step(r, "started", mine);
  r.setups.step(mine + 1, "failed");
  r.setups.step(mine + 1, "closed");
  assert.equal(
    stateOf(r.drafts).held,
    true,
    "another window's failure and closing put nothing back",
  );
  r.setups.step(mine + 1, "done");
  await turn();
  assert.equal(stateOf(r.drafts).held, true, "another window's done does not send it");
  assert.deepEqual(r.sent, []);
});

test("a second started, with no failure between, keeps the message already held", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "keep me", BOT);
  await ask(r);
  step(r, "started");
  typed(r.drafts, CHANNEL, "new text", BOT);
  step(r, "started");
  step(r, "done");
  await turn();
  assert.deepEqual(
    r.sent.map((m) => m.text),
    ["keep me"],
  );
  assert.equal(stateOf(r.drafts).text, "new text");
});

test("a place dropped while its message is held sends nothing at done and frees the bytes", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "hello", BOT);
  file(r.drafts, CHANNEL, "a.txt");
  await ask(r);
  step(r, "started");
  r.drafts.phase({ is: "unpaired" });
  assert.equal(r.drafts.stats().bytes, 0);
  step(r, "done");
  await turn();
  assert.deepEqual(r.sent, []);
  assert.equal(stateOf(r.drafts).text, "");
});

test("the held message is main's: no page is needed from the ask to the done", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "hello", BOT);
  await r.setups.ask({ id: 99, kind: "composer", binding: null }, { place: CHANNEL, bot: BOT });
  step(r, "started");
  step(r, "done");
  await turn();
  assert.equal(r.sent.length, 1);
});

test("a place dropped while its message is held tells its windows an empty draft that holds nothing", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "hello", BOT);
  await ask(r);
  step(r, "started");
  assert.equal(r.told.at(-1)?.held, true);
  r.drafts.phase({ is: "unpaired" });
  assert.equal(r.told.at(-1)?.text, "");
  assert.equal(r.told.at(-1)?.held, undefined, "the held message went with the place");
  assert.equal(stateOf(r.drafts).held, undefined);
});

test("a thread's composer sets nothing up: the ask is refused and the steps hold nothing, while the channel's and the panel's still do", async () => {
  const r = rig();
  typed(r.drafts, THREAD, "in the thread", BOT);
  await assert.rejects(ask(r, THREAD), /refused: composer:setup/);
  assert.deepEqual(r.opened, [], "no window was opened for it");
  step(r, "started");
  assert.equal(stateOf(r.drafts, THREAD).held, undefined);
  assert.equal(stateOf(r.drafts, THREAD).text, "in the thread");
  // The store holds nothing for a thread either, whoever asks (a set-up another window opened is the channel's own).
  r.drafts.hold(THREAD, BOT);
  assert.equal(stateOf(r.drafts, THREAD).held, undefined);
  assert.equal(stateOf(r.drafts, THREAD).text, "in the thread");
  // The panel's own composer at the top level asks and its message goes as a prompt to the channel.
  typed(r.drafts, PANEL, "panel", BOT);
  assert.deepEqual(await ask(r, PANEL), { is: "opened" });
  step(r, "started");
  assert.equal(stateOf(r.drafts, PANEL).held, true);
  step(r, "done");
  await turn();
  assert.deepEqual(
    r.sent.map((m) => [m.text, m.thread]),
    [["panel", undefined]],
  );
});

test("a message past the frame is not held: started leaves it in the draft", async () => {
  const r = rig();
  // 1,000,000 bytes is the most a content may be, and a prompt's JSON takes a few of them for its own words.
  const body = "a".repeat(1_000_000);
  typed(r.drafts, CHANNEL, body, BOT);
  await ask(r);
  step(r, "started");
  const state = stateOf(r.drafts);
  assert.equal(state.text, body);
  assert.equal(state.label, BOT);
  assert.equal(state.held, undefined);
  step(r, "done");
  await turn();
  assert.deepEqual(r.sent, []);
  assert.equal(stateOf(r.drafts).text, body);
});

test("a form that closed before the ask returned follows nothing: a later change of the bot's set-up holds and sends no draft", async () => {
  // The window closes while its page loads, before the ask has its answer: the answer says opened, and no window is there to follow.
  const r = rig([{ is: "opened" }], ({ close }) => close());
  typed(r.drafts, CHANNEL, "half written", BOT);
  assert.deepEqual(await ask(r), { is: "opened" });
  // A set-up of the same bot that changes it (the channel's settings): a window of its own, whose steps are not the first mention's.
  const change = r.show();
  step(r, "started", change);
  step(r, "done", change);
  await turn();
  assert.equal(stateOf(r.drafts).text, "half written", "the draft stays in the field");
  assert.equal(stateOf(r.drafts).held, undefined);
  assert.deepEqual(r.sent, [], "nothing is sent");
});

test("a change of the bot's set-up that opens after a first one ended holds and sends nothing", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "first", BOT);
  await ask(r);
  step(r, "started");
  step(r, "failed");
  step(r, "closed");
  typed(r.drafts, CHANNEL, "second", BOT);
  const change = r.show();
  step(r, "started", change);
  step(r, "done", change);
  await turn();
  assert.deepEqual(r.sent, []);
  assert.equal(stateOf(r.drafts).text, "second", "the draft the page typed stays in the field");
});

test("a first set-up of another bot, or one that is not open any more, is not followed when another window opened it", async () => {
  const r = rig();
  typed(r.drafts, CHANNEL, "x", BOT);
  r.setups.opened(FORM, ID, BOT);
  step(r, "started", 7);
  assert.equal(stateOf(r.drafts).held, undefined, "no window was open to follow");
});
