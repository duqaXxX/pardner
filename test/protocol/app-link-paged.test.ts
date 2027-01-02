/**
 * The app's paged history (design 4.3 points 3 to 5, 5.1 to 5.5): the start set, `loaded`, the read-back, the pages of a channel and of a
 * thread, the drop and a relay restart, on real bytes and the frames of `reading-world.ts`. A test named after one of the model's ends
 * with ` [model L...]`; the model is `actions/scripts/2026-11-13-app-protocol-model` (README, "The light device and its pages").
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../src/protocol/bytes.ts";
import { type FieldSlot, fieldDraft, fieldSlot } from "../../src/protocol/fields.ts";
import { decodeFrame, type Frame } from "../../src/protocol/frames.ts";
import { signedId } from "../../src/protocol/ids.ts";
import type { AppEffect, AppPersist, MessageView, Stored } from "../../src/protocol/index.ts";
import { head, rowOf, writeItem } from "../../src/protocol/items.ts";
import { spaceNonce } from "../../src/protocol/member-log.ts";
import {
  decodeMessage,
  type MessageHeader,
  messageChecker,
  type Reference,
  sealMessage,
} from "../../src/protocol/messages.ts";
import { threadsOf } from "../../src/protocol/paging.ts";
import type { RowName } from "../../src/protocol/table.ts";
import type { WorkState } from "../../src/protocol/words.ts";

/** How many replies a thread of these tests holds: more than one screen of it. */
const MANY = 10;

import type { Bytes, Platform } from "../../src/protocol/platform.ts";
import { encodeName, encodeProfile } from "../../src/protocol/profile.ts";
import { Reading, type Stub } from "../../src/protocol/reading.ts";
import type { KeptItem } from "../../src/protocol/records.ts";
import { platform } from "../relay/support.ts";
import { fill, type Keyed, keyed, message, sentBy, signedDeletion } from "../relay/world.ts";
import { idList, idRecords, itemList, itemRecords } from "../support/records.ts";
import { gate, rig } from "./app-link-rig.ts";
import { addChannel, lateEpoch, lateGap, scene, wrongSeal } from "./reading-world.ts";

type Sent<T extends Frame["type"]> = Extract<Frame, { type: T }>;
const sentFrames = (fx: AppEffect[]): Frame[] =>
  fx.flatMap((e) => {
    if (e.do !== "send") return [];
    const f = decodeFrame(e.bytes, false, "relay");
    const g = f.ok ? f : decodeFrame(e.bytes, true, "relay");
    assert.ok(g.ok);
    return [g.value];
  });
const gets = (fx: AppEffect[]) => sentFrames(fx).filter((f): f is Sent<"get"> => f.type === "get");
const reads = (fx: AppEffect[]) =>
  sentFrames(fx).filter((f) => f.type === "read" || f.type === "read-light");
const asked = (fx: AppEffect[]) => gets(fx).flatMap((g) => g.positions.map((p) => p.position));
const views = (fx: AppEffect[]): MessageView[] =>
  fx.flatMap((e) => (e.do === "deliver" && e.out.do === "message" ? [e.out] : []));
const has = (fx: AppEffect[], d: AppEffect["do"]) => fx.some((e) => e.do === d);
const at = (fx: AppEffect[], d: AppEffect["do"]) => fx.findIndex((e) => e.do === d);

/** A name made of `n`: 16 bytes, so that hundreds of messages have each their own. */
const named = (n: number): Bytes => Uint8Array.from([n >> 8, n & 255, ...new Array(14).fill(7)]);

/**
 * alice's first device as the app, her space, a conversation channel with its epoch, and writers that put messages on the wire: `say` her
 * text or prompt, `bot` the bot's own. Every message has a counter and a name of its own.
 */
function world(second?: Keyed) {
  const s = scene();
  if (second) s.entry(s.alice.add(s.log, second)); // another bot of alice's, before the epochs seal to her devices
  const home = addChannel(s, spaceNonce(platform, s.alice.id));
  const homeEpoch = home.epoch();
  const epoch = s.epoch();
  let counter = 0;
  const put = (
    from: typeof s.alice.first,
    channel: Bytes,
    e: typeof epoch,
    over: Partial<MessageHeader>,
    files: Bytes[] = [],
  ) => {
    const n = ++counter;
    const position = s.wire.put(
      4,
      message(
        from,
        channel,
        e,
        { name: named(n), counter: n, incarnation: s.wire.incarnation, ...over },
        files,
      ),
    );
    return { position, ref: { device: from.id, name: named(n) } satisfies Reference };
  };
  const say = (over: Partial<MessageHeader> = {}, files: Bytes[] = []) =>
    put(s.alice.first, s.channel, epoch, { ...head("text"), ...over }, files);
  const prompt = (over: Partial<MessageHeader> = {}) =>
    say({ ...head("prompt"), to: s.bot.id, ...over });
  const bot = (row: RowName, over: Partial<MessageHeader> = {}) =>
    put(s.bot, s.channel, epoch, { ...head(row), ...over });
  /** A message of the bot's with a content of its own, in the space or the channel. */
  const sealed = (inHome: boolean, row: RowName, content: string) => {
    const n = ++counter;
    const [channel, e] = inHome ? [home.id, homeEpoch] : [s.channel, epoch];
    return s.wire.put(
      4,
      sentBy(
        s.bot,
        sealMessage(
          platform,
          e.key,
          {
            channel,
            counter: n,
            epoch: e.id,
            sender: s.bot.id,
            run: fill(4, 16),
            incarnation: s.wire.incarnation,
            time: 1_700_000_000_000,
            ...head(row),
            name: named(n),
          },
          { files: [], content },
        ),
      ),
    );
  };
  const inSpace = (row: RowName, content: string) => sealed(true, row, content);
  const state = (content: string) => sealed(false, "channel", content);
  return { s, epoch, home, say, prompt, bot, inSpace, state, put };
}
type World = ReturnType<typeof world>;

/** The content of a bot's state that names the threads rooted at `roots` working. */
const working = (...roots: Reference[]) =>
  writeItem("channel", {
    folder: "/work/a",
    state: "usable",
    defaults: { model: "m", effort: "high", mode: "normal" },
    working: roots.map((r) => ({ sender: toHex(r.device), name: toHex(r.name) })),
  });

/** The name of the message at `at` on the wire. */
const decodedName = (w: World, at: number): Bytes => {
  const item = w.s.wire.items[at];
  assert.ok(item?.kind === 4);
  const m = decodeMessage(item.signed);
  assert.ok(m.ok);
  return m.value.header.name;
};

/** A `state` field of `by`'s in the thread rooted at `root`, sealed with its value, or with a content this app does not know. */
let states = 4000;
function stateField(w: World, by: Keyed, root: Reference, value: WorkState | { raw: string }) {
  const draft = fieldDraft(root, {
    slot: "state",
    state: typeof value === "string" ? value : "active",
  });
  assert.ok(draft.ok);
  const n = ++states;
  const position = w.s.wire.put(
    4,
    sentBy(
      by,
      sealMessage(
        platform,
        w.epoch.key,
        {
          channel: w.s.channel,
          counter: n,
          epoch: w.epoch.id,
          sender: by.id,
          run: fill(4, 16),
          incarnation: w.s.wire.incarnation,
          time: 1_700_000_000_000,
          ...head("state"),
          name: named(n),
          thread: root,
        },
        { files: [], content: typeof value === "string" ? draft.value.content : value.raw },
      ),
    ),
  );
  return { position, ref: { device: by.id, name: named(n) } satisfies Reference };
}

/** The owner closes the thread rooted at `root` (thread state design 2): a thread with no state is `Active`, and the link holds its digest. */
const closed = (w: World, root: Reference) => stateField(w, w.s.alice.first, root, "done");
/**
 * A thread set `Done`, a prompt and its answer: what a drop may still take, a text between people being kept (channel view paging design,
 * V2). Two messages of the channel's pages, and the state, which the start asks.
 */
function finished(w: World, files: Bytes[] = []) {
  const root = w.say({ ...head("prompt"), to: w.s.bot.id }, files);
  const answer = w.bot("not-run", { re: root.ref, thread: root.ref });
  const state = closed(w, root.ref);
  return { ...root, answer, state };
}
/** `refs` without the state fields `closed` wrote, whose names count from 4001. */
const messages = (refs: Reference[]) =>
  refs.filter((r) => (r.name[0] as number) * 256 + (r.name[1] as number) < 4000);

/** The app link of `w` and its relay's side: the `get`s are left to the test, `serve` answers them as the relay does. */
function app(w: World, over: Parameters<typeof rig>[1] = {}, on?: Platform) {
  const r = rig(w.s, over, w.s.alice.first, on);
  r.answering(false);
  return {
    ...r,
    /** The first pass as stubs, not yet answered. */
    start: (now = 0) => r.connect(now, 0),
    /** The first pass as stubs, every `get` answered. */
    launch: (now = 0) => r.serve(r.connect(now, 0), now),
  };
}

test("the start set holds the thread open by its stubs whole and nothing else, and the screens hear of it at loaded [model L5, L10]", () => {
  const w = world();
  const open = w.prompt(); // never answered, under 150 messages
  for (let i = 0; i < 150; i++) w.say();
  const a = app(w);
  const first = a.start();
  assert.equal(views(first).length, 0, "no message comes with the light pass");
  assert.deepEqual(asked(first), [open.position], "the open thread alone is asked");
  assert.equal(has(first, "loaded"), false, "its answer is owed");
  assert.equal(a.link.loaded, false);
  const done = a.serve(first);
  assert.deepEqual(
    views(done).map((v) => v.position),
    [open.position],
  );
  assert.equal(has(done, "loaded"), true);
  assert.ok(
    at(done, "loaded") > done.findIndex((e) => e.do === "deliver" && e.out.do === "message"),
  );
  assert.equal(a.link.loaded, true);
});

test("an item its writer may not send holds no thread open and opens none: a piece that says it closes, a prompt a bot wrote (messages design 8)", () => {
  const w = world();
  const open = w.prompt();
  const start = w.bot("started", { re: open.ref, thread: open.ref });
  const piece = w.bot("piece", { re: start.ref, thread: open.ref, closes: true });
  w.bot("prompt", { to: w.s.bot.id }); // no app wrote it: it roots no thread
  for (let i = 0; i < 150; i++) w.say();
  const a = app(w);
  assert.deepEqual(asked(a.start()), [open.position, start.position, piece.position]);
});

test("the start set asks a thread rooted at the start of a turn no prompt opened: its open request is there to answer (messages design 6)", () => {
  const w = world();
  const start = w.bot("started");
  const request = w.bot("request", { re: start.ref, thread: start.ref });
  const over = w.bot("started");
  w.bot("closing", { re: over.ref, thread: over.ref });
  for (let i = 0; i < 150; i++) w.say();
  const a = app(w);
  assert.deepEqual(asked(a.start()), [start.position, request.position]);
});

test("the start set asks the newest channel name an app wrote: one a bot wrote after it hides nothing (messages design 8, case 14)", () => {
  const w = world();
  const named = rename(w, "docs");
  w.bot("channel-name");
  const a = app(w);
  assert.deepEqual(asked(a.start()), [named]);
});

test("the rest duties wait for loaded: the sections' recheck and the device list are told once the start set is answered, not at the light rest [model L10]", () => {
  const w = world();
  w.prompt();
  const a = app(w);
  const first = a.start();
  assert.equal(has(first, "devices"), false, "the device list waits");
  assert.equal(
    first.some((e) => e.do === "arrangement" && e.current),
    false,
    "the sections are not current while the space is a stub",
  );
  const done = a.serve(first);
  assert.equal(has(done, "devices"), true);
  assert.equal(
    done.some((e) => e.do === "arrangement" && e.current),
    true,
  );
  assert.ok(at(done, "loaded") < at(done, "devices"));
});

test("a start set of more than 256 positions goes in gets of at most 256 and loaded waits for the last [model L5]", () => {
  const w = world();
  for (let i = 0; i < 300; i++) w.prompt();
  const a = app(w);
  const first = a.start();
  const sent = gets(first);
  assert.deepEqual(
    sent.map((g) => g.positions.length),
    [256, 44],
  );
  const second = a.serve(
    first.filter(
      (e) =>
        e.do !== "send" || sentFrames([e])[0]?.type !== "get" || sentFrames([e])[0] === sent[0],
    ),
  );
  assert.equal(has(second, "loaded"), false, "one get is unanswered");
  assert.equal(views(second).length, 0, "the batch's messages wait for its last answer");
  const rest = a.serve(first.filter((e) => e.do !== "send" || sentFrames([e])[0] !== sent[0]));
  assert.equal(views(rest).length, 300);
  assert.equal(has(rest, "loaded"), true);
});

test("a thread whose prompt a bot answered is not asked, and a request nobody edited is: only the stubs decide [model L5]", () => {
  const w = world();
  const done = w.prompt();
  w.bot("not-run", { re: done.ref, thread: done.ref });
  const waits = w.prompt();
  w.bot("not-run", { re: waits.ref, thread: waits.ref });
  const turn = { device: w.s.bot.id, name: fill(71, 16) };
  const request = w.bot("request", { re: turn, thread: waits.ref });
  for (let i = 0; i < 5; i++) w.say();
  const a = app(w);
  const fx = a.start();
  assert.deepEqual(asked(fx), [waits.position, waits.position + 1, request.position]);
  assert.equal(has(a.serve(fx), "loaded"), true);
});

test("two messages of one bot with one name do not stop the start set: the thread is asked and loaded follows [advisory vvg6 F5]", () => {
  const w = world();
  const own = w.bot("text");
  const name = fill(77, 16);
  w.bot("text", { name }); // no `to`
  w.bot("change", { name, to: w.s.bot.id, re: own.ref }); // the same name, with a `to`, no thread
  const request = w.bot("request", {
    re: { device: w.s.alice.first.id, name: fill(78, 16) },
    thread: { device: w.s.bot.id, name },
  });
  const a = app(w);
  let fx: AppEffect[] = [];
  assert.doesNotThrow(() => {
    fx = a.start();
  });
  assert.ok(asked(fx).includes(request.position), "the thread of the forged root is asked");
  assert.equal(has(a.serve(fx), "loaded"), true);
});

test("loaded does not wait for a got tombstone's judgement, which the next head makes [U1 ledger row 9]", () => {
  const w = world();
  const open = w.prompt();
  w.say();
  const a = app(w);
  const fx = a.start();
  const [get] = gets(fx);
  assert.ok(get);
  const m = decodeMessage((w.s.wire.items[open.position] as { signed: Uint8Array }).signed);
  assert.ok(m.ok);
  const out = a.give(
    [
      {
        type: "got",
        request: get.request,
        position: open.position,
        kind: 5,
        tombstone: {
          id: signedId(platform, (w.s.wire.items[open.position] as { signed: Uint8Array }).signed),
          kind: 4,
          channel: w.s.channel,
          header: {
            sender: m.value.header.sender,
            name: m.value.header.name,
          },
        },
      },
      { type: "result", request: get.request, code: 0 },
    ],
    0,
  );
  assert.equal(has(out, "loaded"), true, "loaded, with the tombstone not judged yet");
  assert.equal(views(out).length, 0);
});

test("a message that came whole in the first pass asks nothing of its thread before the start set is chosen, so loaded waits for that thread [design 4.3 point 4]", () => {
  const w = world();
  const root = w.prompt(); // never answered: the start set asks this thread
  const reply = w.say({ thread: root.ref });
  const a = app(w);
  // The pass stops before the reply, which then comes whole: the reading is not at rest, so no start set is chosen.
  a.connect(0, 0, (frames) => frames.slice(0, -2));
  const [item, head] = w.s.wire.push(reply.position);
  assert.ok(item && head);
  assert.deepEqual(views(a.give([item], 0)), [], "control: the reply waits for its thread");
  const rested = a.give([head], 0);
  assert.deepEqual(asked(rested), [root.position], "the rest asks what the thread lacks");
  assert.equal(has(rested, "loaded"), false, "loaded waits for it, as part of the start set");
  assert.equal(has(a.serve(rested), "loaded"), true);
});

test("a prompt of the outbox read back from its stub clears the outbox, and nothing is sent before the answer: a store gone back never sends again [model L7]", () => {
  const w = world();
  w.say();
  const first = app(w);
  first.launch();
  const sent = first.link.send(
    w.s.channel,
    { ...head("text"), content: JSON.stringify({ text: "hi" }) },
    10,
  );
  assert.ok(typeof sent === "object");
  const placed = first.settle(sent.effects, 10);
  const submit = sentFrames(placed).find((f): f is Sent<"submit"> => f.type === "submit");
  assert.ok(submit, "the first run sends it");
  w.s.wire.put(submit.kind, { signed: submit.signed, sig: submit.sig });
  const stored = first.outWrites.at(-1);
  assert.equal(
    stored?.channels.some((c) => c.items.length > 0),
    true,
    "the store holds the item built",
  );
  // A run that read nothing of it: its outbox holds the item, the relay holds it as a stub.
  const second = app(w, { outbox: stored });
  const fx = second.start(0);
  const own = w.s.wire.items.length - 1;
  assert.deepEqual(asked(fx), [own], "the own stub whose name the outbox holds is asked");
  assert.equal(
    sentFrames(fx).some((f) => f.type === "submit"),
    false,
    "nothing is sent before the read-back",
  );
  const done = second.serve(fx, 0);
  assert.equal(
    sentFrames(done).some((f) => f.type === "submit"),
    false,
    "read back: nothing is sent again",
  );
  assert.equal(
    second.outWrites.at(-1)?.channels.every((c) => c.items.length === 0),
    true,
    "the outbox is clear",
  );
  assert.equal(has(done, "loaded"), true);
});

test("a relay restart asks again what the screens hold, silently: nothing is delivered twice, and no profile, name or section is told gone before loaded [model L6, L10]", () => {
  const w = world();
  w.inSpace("profile", encodeProfile({ name: "mini" }));
  const open = w.prompt();
  w.say();
  const a = app(w);
  const first = a.launch();
  assert.equal(first.filter((e) => e.do === "profile").length, 1);
  assert.deepEqual(
    views(first).map((v) => v.position),
    [open.position],
  );
  a.drop(1);
  w.s.wire.incarnation = fill(8, 16);
  const fx = a.connect(60_000, 0, a.stubs);
  const inc = fx.find((e) => e.do === "deliver" && e.out.do === "incarnation");
  assert.ok(inc?.do === "deliver" && inc.out.do === "incarnation" && inc.out.changed);
  assert.equal(a.link.loaded, false, "the rest duties wait");
  assert.equal(
    fx.some((e) => e.do === "profile"),
    false,
    "no profile told gone at the light rest",
  );
  assert.equal(
    fx.some((e) => e.do === "arrangement" && e.current),
    false,
  );
  assert.ok(asked(fx).includes(open.position), "the position the screens hold is asked again");
  const done = a.serve(fx, 60_000);
  assert.equal(views(done).length, 0, "nothing the screens hold is told again");
  assert.equal(
    done.filter((e) => e.do === "profile").length,
    0,
    "the same profile read again is no change",
  );
  assert.equal(has(done, "loaded"), true);
  assert.equal(
    done.some((e) => e.do === "arrangement" && e.current),
    true,
  );
});

test("a connection dropped with the start set's get in flight asks it again at the next rest, and loaded follows [model L11]", () => {
  const w = world();
  const open = w.prompt();
  w.say();
  const a = app(w);
  const first = a.start();
  assert.deepEqual(asked(first), [open.position]);
  a.drop(5);
  const again = a.connect(60_000, w.s.wire.items.length);
  assert.deepEqual(asked(again), [open.position], "asked again once the resume has rested");
  assert.equal(
    reads(again).every((f) => f.type === "read"),
    true,
    "the resume after the first rest is a whole read",
  );
  const done = a.serve(again, 60_000);
  assert.deepEqual(
    views(done).map((v) => v.position),
    [open.position],
  );
  assert.equal(has(done, "loaded"), true);
});

/** The page effects of `fx`, in order. */
const pages = (fx: AppEffect[]) =>
  fx.flatMap((e) => (e.do === "page" ? [{ page: e.page, done: e.done, root: e.root }] : []));
const nth = (list: { position: number }[], from: number, to: number) =>
  list.slice(from, to).map((x) => x.position);

/** A launched app on a channel of `n` texts, every get answered. */
function paged<T extends { position: number; ref: Reference } = ReturnType<World["say"]>>(
  n: number,
  before: (w: World) => void = () => undefined,
  one: (w: World) => T = (w) => w.say() as T,
) {
  const w = world();
  before(w);
  const texts = Array.from({ length: n }, () => one(w));
  const a = app(w);
  const loaded = a.launch();
  /** Asks a page and returns its effects, the gets not yet answered. */
  const ask = (now: number, root?: Reference) => {
    const r = a.link.page(w.s.channel, now, root);
    assert.ok(typeof r === "object", `a page is asked, not ${r}`);
    return { page: r.page, fx: a.settle(r.effects, now) };
  };
  return { w, a, texts, loaded, ask };
}

test("a page is the newest 100 messages below the floor, told together when its last get is answered, then the page effect with the floor moved [model L12]", () => {
  const { w, a, texts, loaded, ask } = paged(250);
  assert.equal(views(loaded).length, 0, "the start holds none of the texts");
  const channel = w.s.channel;
  assert.equal(
    a.link.floor(channel),
    w.s.wire.items.length,
    "no page moved the floor: it is the head",
  );
  const first = ask(1);
  assert.deepEqual(asked(first.fx), nth(texts, 150, 250));
  assert.equal(a.link.page(channel, 2), "busy", "one page of a channel at a time");
  const done = a.serve(first.fx, 1);
  assert.equal(views(done).length, 100, "told together");
  assert.ok(
    at(done, "page") > done.findLastIndex((e) => e.do === "deliver"),
    "the page effect follows its messages",
  );
  assert.deepEqual(pages(done), [{ page: first.page, done: false, root: undefined }]);
  assert.equal(
    a.link.floor(channel),
    texts[150]?.position,
    "the floor moved down to the page's lowest",
  );
  const second = a.serve(ask(2).fx, 2);
  assert.equal(views(second).length, 100);
  assert.equal(pages(second)[0]?.done, false);
  const third = a.serve(ask(3).fx, 3);
  assert.deepEqual(
    views(third).map((v) => v.position),
    nth(texts, 0, 50),
  );
  assert.equal(pages(third)[0]?.done, true, "nothing older is left");
  const last = ask(4);
  assert.deepEqual(asked(last.fx), [], "nothing to ask");
  assert.deepEqual(pages(last.fx), [{ page: last.page, done: true, root: undefined }]);
});

test("a page is refused before loaded, for the space and for a channel nobody read [model L2]", () => {
  const { w, a } = paged(3, (x) => x.prompt());
  assert.equal(a.link.page(w.home.id, 1), "bad-input");
  assert.equal(a.link.page(fill(1), 1), "bad-input");
  const early = app(w);
  early.start();
  assert.equal(early.link.page(w.s.channel, 1), "not-ready");
});

test("a page cut between a prompt and its answer holds the prompt: the answer is never a channel line without it [model L12]", () => {
  const w = world();
  const p = w.prompt();
  w.bot("not-run", { re: p.ref, thread: p.ref });
  const state = closed(w, p.ref);
  const last = Array.from({ length: 99 }, () => w.say());
  const a = app(w);
  a.launch();
  // The thread is answered and `done`, so nothing of it but its state is held before a page; the newest 100 are the 99 texts and the answer, and the prompt is the 101st.
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  const fx = a.settle(r.effects, 1);
  const list = asked(fx);
  assert.equal(list.length, 102);
  assert.equal(list[0], p.position, "the prompt the answer names, first");
  assert.equal(list[1], p.position + 1);
  assert.equal(list[2], state.position, "and its state: the whole thread");
  assert.equal(list.at(-1), last.at(-1)?.position);
});

test("a thread's page asks the whole thread and nothing of the channel, moves the thread's floor, not the channel's, and leaves nothing older [model L14, whole threads]", () => {
  const w = world();
  const root = w.say();
  const members = Array.from({ length: 150 }, () => w.say({ thread: root.ref }));
  for (let i = 0; i < 20; i++) w.say();
  const a = app(w);
  a.launch();
  const channel = w.s.channel;
  const head = a.link.floor(channel);
  assert.equal(
    a.link.page(channel, 1, { device: root.ref.device, name: fill(1, 16) }),
    "bad-input",
    "no such root",
  );
  const r = a.link.page(channel, 1, root.ref);
  assert.ok(typeof r === "object");
  const fx = a.settle(r.effects, 1);
  assert.deepEqual(asked(fx), [root.position, ...nth(members, 0, 150)]);
  const done = a.serve(fx, 1);
  assert.equal(views(done).length, 151);
  assert.deepEqual(pages(done), [{ page: r.page, done: true, root: root.ref }]);
  assert.equal(a.link.floor(channel, root.ref), 0);
  assert.equal(a.link.floor(channel), head, "the channel's floor did not move");
});

test("a channel's page also holds the root a message names by its thread, below the floor [model L14, design 5.2 row 14]", () => {
  const w = world();
  const root = w.say();
  for (let i = 0; i < 100; i++) w.say();
  const reply = w.say({ thread: root.ref });
  const a = app(w);
  a.launch();
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  const list = asked(a.settle(r.effects, 1));
  assert.equal(list.includes(root.position), true);
  assert.equal(list.at(-1), reply.position);
});

test("a connection dropped with a page in flight keeps the page: the next rest asks its positions again, and the page ends with the answer [hard case: a reconnection mid-page]", () => {
  const { w, a, ask } = paged(120);
  const first = ask(1);
  const list = asked(first.fx);
  assert.equal(list.length, 100);
  a.drop(5);
  assert.equal(a.link.page(w.s.channel, 6), "busy", "the page is still in flight");
  const again = a.connect(60_000, w.s.wire.items.length);
  assert.deepEqual(asked(again), list);
  const done = a.serve(again, 60_000);
  assert.equal(views(done).length, 100);
  assert.deepEqual(pages(done), [{ page: first.page, done: false, root: undefined }]);
});

test("a page's get and an outbox submit in flight are answered each by its own request [U1 ledger row 6]", () => {
  const { w, a, ask } = paged(120);
  const first = ask(1);
  const sent = a.link.send(
    w.s.channel,
    { ...head("text"), content: JSON.stringify({ text: "hi" }) },
    2,
  );
  assert.ok(typeof sent === "object");
  const fx = a.settle(sent.effects, 2);
  const submit = sentFrames(fx).find((f): f is Sent<"submit"> => f.type === "submit");
  assert.ok(submit, "the outbox sends while the get waits");
  const [get] = gets(first.fx);
  assert.ok(get);
  assert.notEqual(submit.request, get.request);
  const mid = a.give([{ type: "result", request: submit.request, code: 0 }], 3);
  assert.equal(has(mid, "page"), false, "the submit's result does not end the page");
  const done = a.serve(first.fx, 3);
  assert.equal(pages(done).length, 1);
});

test("a live message of a thread the screens do not hold asks the whole thread, once, and is told with it [model L5, whole threads]", () => {
  const w = world();
  const root = w.say();
  const old = Array.from({ length: 3 }, () => w.say({ thread: root.ref }));
  for (let i = 0; i < 150; i++) w.say();
  const a = app(w);
  a.launch();
  const from = w.s.wire.items.length;
  const fresh = w.say({ thread: root.ref });
  const fx = a.give(w.s.wire.push(from), 5);
  assert.deepEqual(views(fx), [], "nothing of the thread before the rest of it");
  assert.deepEqual(asked(fx), [root.position, ...old.map((m) => m.position)]);
  const done = a.serve(fx, 5);
  assert.deepEqual(
    views(done).map((v) => v.position),
    [root.position, ...old.map((m) => m.position), fresh.position],
    "the thread together, in position order",
  );
  const n = w.s.wire.items.length;
  w.say({ thread: root.ref });
  const more = a.give(w.s.wire.push(n), 6);
  assert.deepEqual(asked(more), [], "a thread on the screens is not asked again");
  assert.equal(views(more).length, 1, "and its next message is told at once");
});

test("a state that names a thread working has it fetched whole once the state is read; a bot out of the log, a root of another bot and the state before an unreadable newest are decided by the stubs and the log [model L15]", () => {
  const second = keyed("bot");
  const w = world(second);
  const root = w.prompt();
  w.bot("not-run", { re: root.ref, thread: root.ref }); // answered: open by no prompt
  const other = w.say({ ...head("prompt"), to: second.id }); // a root of another bot, answered by it
  const from = { re: other.ref, thread: other.ref };
  const start = w.put(second, w.s.channel, w.epoch, { ...head("started"), ...from });
  w.put(second, w.s.channel, w.epoch, { ...head("closing"), re: start.ref, thread: other.ref });
  const otherClosed = closed(w, other.ref);
  const older = w.state(working(root.ref, other.ref));
  const newest = w.state("{}");
  for (let i = 0; i < 5; i++) w.say();
  const a = app(w);
  const first = a.start();
  assert.deepEqual(asked(first), [newest], "the newest state of the bot");
  const done = a.serve(first);
  assert.deepEqual(
    asked(done),
    [newest, older, root.position, root.position + 1, otherClosed.position],
    "the state before the one that does not read, then the thread its state names: the root of another bot is left, and after `loaded` its state alone is asked",
  );
  assert.equal(has(done, "loaded"), true);
  // The same state of a bot the log no longer names counts for nothing.
  const gone = world();
  const r2 = gone.prompt();
  gone.bot("not-run", { re: r2.ref, thread: r2.ref });
  const r2Closed = closed(gone, r2.ref);
  const st = gone.state(
    writeItem("channel", {
      folder: "/work/a",
      state: "usable",
      defaults: { model: "m", effort: "high", mode: "normal" },
      working: [{ sender: toHex(r2.ref.device), name: toHex(r2.ref.name) }],
    }),
  );
  gone.s.entry(gone.s.alice.remove(gone.s.log, gone.s.bot));
  const b = app(gone);
  const fx = b.launch();
  assert.deepEqual(asked(fx), [st, r2Closed.position], "the state is asked, and names nothing");
  assert.equal(has(fx, "loaded"), true);
});

test("a channel's state with a word this app does not know is unreadable for it, so the one before is asked (messages design 7)", () => {
  const w = world();
  const root = w.prompt();
  w.bot("not-run", { re: root.ref, thread: root.ref });
  const older = w.state(working(root.ref));
  const newest = w.state(JSON.stringify({ ...JSON.parse(working()), state: "busy" }));
  for (let i = 0; i < 5; i++) w.say();
  const a = app(w);
  const first = a.start();
  assert.deepEqual(asked(first), [newest], "the newest state of the bot");
  assert.ok(asked(a.serve(first)).includes(older), "the state before it is asked");
});

test("the space is asked whole but a bot's older profile, and the profile before an unreadable newest is asked once [model L15]", () => {
  const w = world();
  const old = w.inSpace("profile", encodeProfile({ name: "old" }));
  const fresh = w.inSpace("profile", encodeProfile({ name: "new" }));
  w.say();
  const a = app(w);
  const fx = a.launch();
  assert.deepEqual(asked(fx), [fresh], "only the newest of the bot");
  assert.equal(old < fresh, true);
  assert.deepEqual(
    fx.flatMap((e) => (e.do === "profile" ? [e.profile?.name] : [])),
    ["new"],
  );
  const v = world();
  const good = v.inSpace("profile", encodeProfile({ name: "kept" }));
  const bad = v.inSpace("profile", "not a profile");
  const b = app(v);
  const out = b.launch();
  assert.deepEqual(
    asked(out),
    [bad, good],
    "the one before is asked when the newest does not read",
  );
  assert.deepEqual(
    out.flatMap((e) => (e.do === "profile" ? [e.profile?.name] : [])),
    ["kept"],
  );
});

test("a drop lets go of what lies below `upTo`, gives the messages back, sets the floor, and a page asks them again, delivered again [model L6, design 5.4]", () => {
  const { w, a, texts, ask } = paged(125, undefined, (x) => finished(x));
  a.serve(ask(1).fx, 1);
  a.serve(ask(2).fx, 2);
  const channel = w.s.channel;
  const cut = texts[75]?.position as number;
  const gone = a.link.drop(channel, cut);
  assert.deepEqual(
    messages(gone).map((r) => toHex(r.name)),
    texts.slice(25, 75).flatMap((t) => [toHex(t.ref.name), toHex(t.answer.ref.name)]),
    "the held ones below, and none above",
  );
  assert.equal(a.link.floor(channel), cut);
  const again = a.serve(ask(3).fx, 3);
  assert.deepEqual(
    views(again).map((v) => v.position),
    texts.slice(25, 75).flatMap((t) => [t.position, t.answer.position, t.state.position]),
    "delivered again by their own positions",
  );
  assert.deepEqual(a.link.drop(channel, 0), [], "nothing lies below 0");
});

test("a drop keeps the thread open by the stubs and one the screens show running, and forgets a thread it emptied [model L5, design 5.4]", () => {
  const w = world();
  const open = w.prompt(); // open: never answered
  const root = finished(w);
  const reply = w.say({ thread: root.ref });
  for (let i = 0; i < 5; i++) w.say();
  const a = app(w);
  const first = a.launch();
  assert.deepEqual(
    views(first).map((v) => v.position),
    [open.position],
  );
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  a.serve(a.settle(r.effects, 1), 1);
  const upTo = w.s.wire.items.length;
  const kept = a.link.drop(w.s.channel, upTo, [root.ref]);
  assert.equal(
    kept.some((x) => toHex(x.name) === toHex(open.ref.name)),
    false,
    "the open thread stays",
  );
  assert.equal(
    kept.some(
      (x) => toHex(x.name) === toHex(root.ref.name) || toHex(x.name) === toHex(reply.ref.name),
    ),
    false,
    "so does a thread the screens show running",
  );
  const rest = a.link.drop(w.s.channel, upTo);
  assert.equal(
    rest.some((x) => toHex(x.name) === toHex(root.ref.name)) &&
      rest.some((x) => toHex(x.name) === toHex(reply.ref.name)),
    true,
    "idle, it goes",
  );
});

test("a drop lets go of the file keys and the unopened waiting of what it drops, and keeps those of what stays [design 5.4]", () => {
  const w = world();
  const blob = fill(55);
  const filed = finished(w, [blob]);
  const keep = finished(w, [fill(56)]);
  const a = app(w);
  a.launch();
  const channel = w.s.channel;
  const r = a.link.page(channel, 1);
  assert.ok(typeof r === "object");
  a.serve(a.settle(r.effects, 1), 1);
  const known = (b: Bytes) => {
    const open = a.link.openFile(channel, b, new Uint8Array(0));
    return open.ok === false && open.error !== "unknown";
  };
  assert.equal(known(blob) && known(fill(56)), true, "both keys are held once the pages open them");
  a.link.drop(channel, keep.position);
  assert.equal(known(blob), false, "the dropped message's key goes");
  assert.equal(known(fill(56)), true, "the one above the floor stays");
  assert.equal(filed.position < keep.position, true);
});

test("a drop while a relay restart's asking again is unanswered gives nothing back: the screens still hold what it has not given back yet [model L6]", () => {
  const { w, a, texts, ask } = paged(
    125,
    (x) => {
      for (let i = 0; i < 10; i++) x.prompt(); // open threads: the start set is 10 positions, whole
    },
    (x) => finished(x),
  );
  for (let n = 1; n <= 3; n++) a.serve(ask(n).fx, n);
  a.drop(5);
  w.s.wire.incarnation = fill(9, 16);
  const fx = a.connect(60_000, 0, a.stubs);
  const [one, two] = gets(fx);
  assert.ok(one && two, "the held positions and the start set are two gets");
  const part = a.give(
    [
      ...one.positions.map((p) => w.s.wire.got(one.request, p.position)),
      { type: "result", request: one.request, code: 0 },
    ],
    60_000,
  );
  assert.equal(views(part).length, 0, "nothing told again");
  assert.equal(a.link.loaded, false);
  assert.deepEqual(a.link.drop(w.s.channel, w.s.wire.items.length), []);
  a.serve(
    a.give(
      [
        ...two.positions.map((p) => w.s.wire.got(two.request, p.position)),
        { type: "result", request: two.request, code: 0 },
      ],
      60_000,
    ),
    60_000,
  );
  assert.equal(a.link.loaded, true);
  assert.equal(
    messages(a.link.drop(w.s.channel, w.s.wire.items.length)).length,
    2 * texts.length,
    "once loaded, it gives back what the screens hold, the open threads staying",
  );
});

test("a thread a drop took is asked whole again by its next message [model L5, design 5.4, whole threads]", () => {
  const w = world();
  const root = finished(w);
  const old = Array.from({ length: 3 }, () => w.say({ thread: root.ref }));
  for (let i = 0; i < 150; i++) w.say();
  const a = app(w);
  a.launch();
  const from = w.s.wire.items.length;
  w.say({ thread: root.ref });
  a.serve(a.give(w.s.wire.push(from), 5), 5);
  const upTo = w.s.wire.items.length;
  assert.equal(
    a.link.drop(w.s.channel, upTo).length,
    7,
    "the thread's six messages and its state go",
  );
  const next = w.s.wire.items.length;
  const fresh = w.say({ thread: root.ref });
  const fx = a.give(w.s.wire.push(next), 6);
  assert.deepEqual(
    asked(fx),
    [root.position, root.answer.position, root.state.position, ...old.map((m) => m.position), from],
    "the dropped members are asked again",
  );
  assert.deepEqual(views(fx), []);
  assert.equal(views(a.serve(fx, 6)).at(-1)?.position, fresh.position);
});

/** `frames` with the message at `position` as the relay sends it once it erased it: its tombstone, whole. */
function erasing(w: World, position: number) {
  return (frames: Frame[]): Frame[] =>
    frames.map((f) => {
      if (f.type !== "item" || f.position !== position || f.kind !== 4) return f;
      const m = decodeMessage(f.signed);
      assert.ok(m.ok);
      const h = m.value.header;
      return {
        type: "item",
        position: f.position,
        kind: 5,
        tombstone: {
          id: signedId(platform, f.signed),
          kind: 4,
          channel: w.s.channel,
          header: { sender: h.sender, name: h.name, re: h.re, thread: h.thread },
        },
      };
    });
}

/** A deletion by the bot of `targets` in the channel, put on the wire. */
const deletes = (w: World, targets: Reference[], name = fill(60, 16)) =>
  w.s.wire.put(
    6,
    signedDeletion(w.s.bot, {
      channel: w.s.channel,
      signerPerson: w.s.alice.id,
      name,
      targets,
    }),
  );

test("a relay restart after a deletion erased a message the screens held reaches loaded: the position is no stub to ask again [row 1, model L14]", () => {
  const w = world();
  const open = w.prompt(); // fetched whole at the start: the screens hold it
  w.say();
  const a = app(w);
  assert.equal(has(a.launch(), "loaded"), true);
  const from = w.s.wire.items.length;
  deletes(w, [open.ref]);
  a.give(w.s.wire.push(from), 10);
  a.drop(11);
  w.s.wire.incarnation = fill(8, 16);
  const fx = a.serve(a.connect(60_000, 0, erasing(w, open.position)), 60_000);
  assert.deepEqual(asked(fx), [], "a tombstone is asked of no one");
  assert.equal(a.link.loaded, true);
});

test("a deletion takes the messages it covers out of what the screens hold: a drop gives back the others alone [row 1]", () => {
  const w = world();
  const gone = finished(w);
  const kept = finished(w);
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object", "a page is asked");
  a.serve(page.effects, 1);
  const from = w.s.wire.items.length;
  deletes(w, [gone.ref, gone.answer.ref]);
  a.give(w.s.wire.push(from), 10);
  assert.deepEqual(
    messages(a.link.drop(w.s.channel, w.s.wire.items.length)),
    [kept.ref, kept.answer.ref],
    "the deleted message is none the screens hold",
  );
});

test("after a deletion and after a relay restart the threads a drop reads equal a fresh computation, and it gives back what it did [#701]", () => {
  const w = world();
  w.prompt(); // never answered: its thread stays
  const gone = finished(w);
  const kept = finished(w);
  const channel = w.s.channel;
  const lists: (readonly Stub[])[] = [];
  const orig = Reading.prototype.headers;
  Reading.prototype.headers = function (this: Reading, of: Bytes) {
    const heads = orig.call(this, of);
    if (toHex(of) === toHex(channel)) lists.push(heads);
    return heads;
  };
  const same = (what: string) => {
    const heads = lists.at(-1) as readonly Stub[];
    assert.ok(threadsOf(heads).size > 0, what);
    assert.deepEqual([...threadsOf(heads)], [...threadsOf([...heads])], what);
    return heads;
  };
  try {
    const a = app(w);
    a.launch();
    const paged = (now: number) => {
      const page = a.link.page(channel, now);
      assert.ok(typeof page === "object", "a page is asked");
      a.serve(a.settle(page.effects, now), now);
    };
    paged(1);
    const from = w.s.wire.items.length;
    deletes(w, [gone.ref, gone.answer.ref]);
    a.give(w.s.wire.push(from), 10);
    assert.deepEqual(
      messages(a.link.drop(channel, w.s.wire.items.length)),
      [kept.ref, kept.answer.ref],
      "after the deletion",
    );
    const before = same("after the deletion");
    a.drop(11); // the connection
    w.s.wire.incarnation = fill(8, 16);
    a.serve(
      a.connect(60_000, 0, (frames) =>
        erasing(w, gone.answer.position)(erasing(w, gone.position)(frames)),
      ),
      60_000,
    );
    paged(60_001);
    assert.deepEqual(
      messages(a.link.drop(channel, w.s.wire.items.length)),
      [kept.ref, kept.answer.ref],
      "after the restart",
    );
    assert.notEqual(same("after the restart"), before, "a restart gives a new list of headers");
  } finally {
    Reading.prototype.headers = orig;
  }
});

test("a message the screens held that a deletion read live erases stays answered: the floor read without `Done` stays where it was, and no page asks it again [stub headers design 2.2]", () => {
  const w = world();
  w.say();
  const gone = w.say();
  w.say();
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1, undefined, true);
  assert.ok(typeof page === "object", "a page is asked");
  a.serve(page.effects, 1);
  assert.equal(a.link.floor(w.s.channel, undefined, true), 0, "every loose message is answered");
  const from = w.s.wire.items.length;
  deletes(w, [gone.ref]);
  a.give(w.s.wire.push(from), 10);
  assert.equal(a.link.floor(w.s.channel, undefined, true), 0, "the erased one is answered still");
  const again = a.link.page(w.s.channel, 11, undefined, true);
  assert.ok(typeof again === "object", "a page is asked");
  assert.deepEqual(asked(again.effects), [], "the page asks nothing");
});

test("a message the relay erased while the link was away is no stub: a restart asks only the positions the reading holds as stubs, and reaches loaded [row 1]", () => {
  const w = world();
  const open = w.prompt();
  w.say();
  const a = app(w);
  a.launch();
  a.drop(11);
  deletes(w, [open.ref]); // placed while away: the screens have not read it
  w.s.wire.incarnation = fill(8, 16);
  const fx = a.serve(a.connect(60_000, 0, erasing(w, open.position)), 60_000);
  assert.equal(asked(fx).includes(open.position), false, "the tombstone is not asked again");
  assert.equal(a.link.loaded, true);
});

test("a relay restart drops the asks and the page of the old incarnation: nothing of them is asked under the new, and a page can be asked at once [row 2]", () => {
  const w = world();
  const root = w.prompt();
  const old = Array.from({ length: 150 }, () => w.say());
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  assert.equal(gets(page.effects).length, 1, "the page's get is in flight");
  a.drop(2); // the connection ends with it unanswered
  w.s.wire.incarnation = fill(8, 16);
  const fx = a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.deepEqual(
    asked(fx).filter((p) => old.some((m) => m.position === p)),
    [],
    "no position of the old page",
  );
  assert.deepEqual(
    fx.filter((e) => e.do === "page").map((e) => e.do === "page" && [e.page, e.done]),
    [[page.page, false]],
    "the old page is told ended, not done (row 24)",
  );
  assert.equal(a.link.loaded, true);
  assert.equal(a.link.floor(w.s.channel) > root.position, true);
  assert.equal(typeof a.link.page(w.s.channel, 60_001), "object", "no page is in flight any more");
});

test("a relay restart asks what the screens hold again with the rest of its thread, what was written meanwhile included [row 2, whole threads]", () => {
  const w = world();
  const root = w.prompt(); // open: on the screens after the start
  const a = app(w);
  a.launch();
  a.drop(1);
  const answer = w.bot("not-run", { re: root.ref }); // placed while away: the thread is closed in the new pass
  closed(w, root.ref);
  w.s.wire.incarnation = fill(8, 16);
  const done = a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.ok(views(done).some((v) => v.position === answer.position));
  const from = w.s.wire.items.length;
  const next = w.say({ thread: root.ref });
  const fx = a.give(w.s.wire.push(from), 61_000);
  assert.deepEqual(asked(fx), [], "the thread is whole on the screens");
  assert.equal(
    views(fx).some((v) => v.position === next.position),
    true,
  );
});

test("a drop up to a position below the floor leaves the floor where it is: the messages between are still paged [row 3]", () => {
  const w = world();
  for (let i = 0; i < 250; i++) w.say();
  const a = app(w);
  a.launch();
  const first = a.link.page(w.s.channel, 1);
  assert.ok(typeof first === "object");
  a.serve(first.effects, 1);
  const floor = a.link.floor(w.s.channel);
  assert.equal(floor < w.s.wire.items.length, true, "the first page moved the floor");
  a.link.drop(w.s.channel, floor - 10);
  assert.equal(a.link.floor(w.s.channel), floor, "the floor stays above the position dropped to");
  const next = a.link.page(w.s.channel, 2);
  assert.ok(typeof next === "object");
  assert.equal(
    asked(next.effects).includes(floor - 1),
    true,
    "the message just below the floor is asked",
  );
});

test("a key that arrives while a batch is in flight opens the message the batch holds: the screens are told it opened, never unopened after [row 4]", () => {
  const w = world();
  let sealed!: ReturnType<typeof w.put>;
  const next = lateGap(w.s, (late) => {
    sealed = w.put(w.s.alice.first, w.s.channel, late, { ...head("prompt"), to: w.s.bot.id });
  });
  // open threads: two gets of the start set
  for (let i = 0; i < 300; i++)
    w.put(w.s.alice.first, w.s.channel, next, { ...head("prompt"), to: w.s.bot.id });
  const a = app(w);
  const first = a.start();
  const [one, two] = gets(first);
  assert.ok(one && two, "two gets");
  assert.equal(
    one.positions.some((p) => p.position === sealed.position),
    true,
  );
  const held = a.give(
    [
      ...one.positions.map((p) => w.s.wire.got(one.request, p.position)),
      { type: "result", request: one.request, code: 0 },
    ],
    1,
  );
  assert.equal(views(held).length, 0, "the batch holds its views until its last answer");
  a.drop(2);
  const taken = a.holdRecovery(3);
  const done = [...taken, ...a.serve(a.connect(60_000, w.s.wire.items.length), 60_000)];
  const told = views(done).filter((v) => v.position === sealed.position);
  assert.deepEqual(
    told.map((v) => [v.again, v.text]),
    [[false, "{}"]],
    "told once, opened, as its first view: the screens never saw it unopened",
  );
  assert.equal(a.link.loaded, true);
});

test("the rest duties run at the reading's rest: a push that put it back to reading while the last start batch was in flight defers them to its head [row 5]", () => {
  const w = world();
  w.prompt();
  const a = app(w);
  const first = a.start();
  assert.equal(has(first, "devices"), false);
  const from = w.s.wire.items.length;
  w.say();
  const [item, head] = [
    w.s.wire.push(from).filter((f) => f.type === "item"),
    w.s.wire.push(from).at(-1) as Frame,
  ];
  a.give(item, 1);
  const answered = a.serve(first, 2).slice(first.length);
  assert.equal(has(answered, "loaded"), true, "the start set is answered");
  assert.equal(
    has(answered, "devices"),
    false,
    "the reading is not at rest: the device list waits",
  );
  const rest = a.give([head], 3);
  assert.equal(has(rest, "devices"), true, "told at the head");
  assert.equal(
    rest.some((e) => e.do === "arrangement" && e.current),
    true,
  );
});

test("after a relay restart the floor is where the screens' held messages begin, not the head [row 8]", () => {
  const w = world();
  for (let i = 0; i < 250; i++) w.say();
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.serve(page.effects, 1);
  const floor = a.link.floor(w.s.channel);
  assert.equal(
    floor < w.s.wire.items.length - 50,
    true,
    "a page moved the floor well below the head",
  );
  a.drop(2);
  w.s.wire.incarnation = fill(8, 16);
  a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.equal(a.link.loaded, true);
  assert.equal(
    a.link.floor(w.s.channel),
    floor,
    "the held messages are asked again: the floor is where they begin",
  );
});

test("an older state of the channel, which no batch asks, does not end the run of held messages a floor is found on [running step design 4.2]", () => {
  const w = world();
  for (let i = 0; i < 250; i++) {
    w.say();
    if (i === 220) w.state(working());
  }
  w.state(working());
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.serve(page.effects, 1);
  const floor = a.link.floor(w.s.channel);
  assert.ok(floor < w.s.wire.items.length - 50);
  a.drop(2);
  w.s.wire.incarnation = fill(8, 16);
  a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.equal(a.link.loaded, true);
  assert.equal(a.link.floor(w.s.channel), floor);
});

test("a message placed while the relay was away is no held message: the floor after a restart stays at the head [row 8]", () => {
  const w = world();
  for (let i = 0; i < 250; i++) w.say();
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.serve(page.effects, 1);
  a.drop(2);
  w.say(); // the screens never saw it
  w.s.wire.incarnation = fill(8, 16);
  a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.equal(
    a.link.floor(w.s.channel),
    w.s.wire.items.length,
    "every message at or above the floor is held",
  );
});

test("a page the relay answered 1 or 5 does not move the floor and is not told done [row 7]", () => {
  for (const code of [1, 5] as const) {
    const w = world();
    for (let i = 0; i < 250; i++) w.say();
    const a = app(w);
    a.launch();
    const floor = a.link.floor(w.s.channel);
    const page = a.link.page(w.s.channel, 1);
    assert.ok(typeof page === "object");
    const [get] = gets(page.effects);
    assert.ok(get);
    const fx = a.give([{ type: "result", request: get.request, code }], 2);
    const told = fx.filter((e) => e.do === "page");
    assert.deepEqual(
      told.map((e) => e.do === "page" && [e.page, e.done]),
      [[page.page, false]],
      `result ${code}: told, nothing older is not said`,
    );
    assert.equal(a.link.floor(w.s.channel), floor, `result ${code}: the floor stays`);
    assert.equal(typeof a.link.page(w.s.channel, 3), "object", "asked again");
  }
});

test("a page answered 0 moves the floor to its lowest message [row 7]", () => {
  const w = world();
  for (let i = 0; i < 250; i++) w.say();
  const a = app(w);
  a.launch();
  const floor = a.link.floor(w.s.channel);
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.serve(page.effects, 1);
  assert.equal(a.link.floor(w.s.channel) < floor, true);
});

test("a get cut by a dropped connection after some of its gots asks again, and tells each message of the batch once [row 9]", () => {
  const w = world();
  const open = w.prompt();
  const member = w.say({ thread: open.ref });
  w.say();
  const a = app(w);
  const first = a.start();
  const [get] = gets(first);
  assert.ok(get);
  assert.deepEqual(
    get.positions.map((p) => p.position),
    [open.position, member.position],
  );
  a.give([w.s.wire.got(get.request, open.position)], 1); // the first got arrives, then the connection drops
  a.drop(2);
  const done = a.serve(a.connect(60_000, w.s.wire.items.length), 60_000);
  assert.deepEqual(
    views(done).map((v) => v.position),
    [open.position, member.position],
    "each position once",
  );
  assert.equal(a.link.loaded, true);
});

// A relay restart cuts a `get` after some of its `got`s (fix round 2, rows 18, 21, 24). The messages heard before the cut were never told: a
// position is held only when its view is told, so the new incarnation asks them again, told as any other, never silently.
test("a relay restart that cuts the start set's get after a got still tells that message [row 18]", () => {
  const w = world();
  const open = w.prompt();
  const member = w.say({ thread: open.ref });
  w.say();
  const a = app(w);
  const first = a.start();
  const [get] = gets(first);
  assert.ok(get);
  assert.deepEqual(
    get.positions.map((p) => p.position),
    [open.position, member.position],
  );
  a.give([w.s.wire.got(get.request, open.position)], 1); // the relay dies after the first got
  a.drop(2);
  w.s.wire.incarnation = fill(8, 16); // it comes back with a new incarnation
  const done = a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.equal(a.link.loaded, true);
  assert.deepEqual(
    views(done).map((v) => v.position),
    [open.position, member.position],
    "the open thread's root and member are told once each",
  );
});

test("a relay restart that cuts a page's get after a got tells nothing of it, and the page ends undone [rows 18, 24]", () => {
  const w = world();
  for (let i = 0; i < 250; i++) w.say();
  const a = app(w);
  a.launch();
  const floor = a.link.floor(w.s.channel);
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  const [get] = gets(page.effects);
  assert.ok(get);
  const firstPos = (get.positions[0] as { position: number }).position;
  a.give([w.s.wire.got(get.request, firstPos)], 2); // the relay dies after the first got
  const cut = a.drop(3);
  assert.equal(views(cut).length, 0, "the page's messages are told together, at its end");
  w.s.wire.incarnation = fill(8, 16);
  const done = a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.equal(a.link.loaded, true);
  assert.deepEqual(
    views(done).filter((v) => v.position === firstPos),
    [],
    "what waited is forgotten: the page is asked again",
  );
  const ended = [...cut, ...done].filter((e) => e.do === "page");
  assert.deepEqual(
    ended.map((e) => e.do === "page" && [e.page, e.done]),
    [[page.page, false]],
    "a page dropped with its incarnation is told, not done",
  );
  assert.equal(a.link.floor(w.s.channel), floor, "the floor stays");
  assert.equal(typeof a.link.page(w.s.channel, 61_000), "object", "the page can be asked again");
});

test("a page dropped by a relay restart is told ended once, with nothing heard of it [row 24]", () => {
  const w = world();
  for (let i = 0; i < 250; i++) w.say();
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.drop(2);
  w.s.wire.incarnation = fill(8, 16);
  const done = a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.deepEqual(
    done.filter((e) => e.do === "page").map((e) => e.do === "page" && [e.page, e.done]),
    [[page.page, false]],
  );
});

test("an open thread a state also names working is fetched and told once at the start [row 20]", () => {
  const w = world();
  const root = w.prompt(); // open: no answer
  const member = w.say({ thread: root.ref });
  w.state(
    writeItem("channel", {
      folder: "/work/a",
      state: "usable",
      defaults: { model: "m", effort: "high", mode: "normal" },
      working: [{ sender: toHex(root.ref.device), name: toHex(root.ref.name) }],
    }),
  );
  const a = app(w);
  const done = a.launch();
  assert.equal(has(done, "loaded"), true);
  const told = (p: number) => views(done).filter((v) => v.position === p).length;
  assert.deepEqual([told(root.position), told(member.position)], [1, 1]);
  assert.equal(
    asked(done).filter((p) => p === root.position || p === member.position).length,
    2,
    "each position is asked once",
  );
});

// A deletion read while the batch holds the views of messages it covers (fix round 2, row 19).
test("a deletion read while a batch holds the view of a message it covers: that message is never told after its deletion [row 19]", () => {
  const w = world();
  const old = Array.from({ length: 300 }, () => w.say());
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1); // the newest 100 below the head: one get
  assert.ok(typeof page === "object");
  const [get] = gets(page.effects);
  assert.ok(get);
  const target = get.positions.at(-1)?.position as number;
  const targetMsg = old.find((m) => m.position === target);
  assert.ok(targetMsg);
  // Every got arrives, the result does not: the views wait in the batch.
  a.give(
    get.positions.map((p) => w.s.wire.got(get.request, p.position)),
    2,
  );
  const from = w.s.wire.items.length;
  deletes(w, [targetMsg.ref]);
  const del = a.give(w.s.wire.push(from), 3);
  assert.equal(
    del.some((e) => e.do === "deliver" && e.out.do === "deletion"),
    true,
    "the deletion is told",
  );
  const after = a.give([{ type: "result", request: get.request, code: 0 }], 4);
  assert.deepEqual(
    views(after)
      .map((v) => v.position)
      .filter((p) => p === target),
    [],
    "a deleted message is not told after its deletion",
  );
  assert.equal(views(after).length, get.positions.length - 1, "the page's other messages are told");
  assert.deepEqual(
    a.link
      .drop(w.s.channel, w.s.wire.items.length)
      .filter((r) => toHex(r.name) === toHex(targetMsg.ref.name)),
    [],
    "nor held",
  );
});

test("a deletion read while a get's gots are still coming: the covered message's got is told nowhere [row 19]", () => {
  const w = world();
  const old = Array.from({ length: 300 }, () => w.say());
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  const [get] = gets(page.effects);
  assert.ok(get);
  const target = get.positions.at(-1)?.position as number;
  const targetMsg = old.find((m) => m.position === target);
  assert.ok(targetMsg);
  const before = get.positions.filter((p) => p.position !== target);
  a.give(
    before.map((p) => w.s.wire.got(get.request, p.position)),
    2,
  );
  const from = w.s.wire.items.length;
  deletes(w, [targetMsg.ref]);
  a.give(w.s.wire.push(from), 3);
  const after = a.give(
    [w.s.wire.got(get.request, target), { type: "result", request: get.request, code: 0 }],
    4,
  );
  assert.equal(
    views(after).some((v) => v.position === target),
    false,
  );
  assert.equal(views(after).length, get.positions.length - 1);
});

test("a drop gives back no message whose fetch is still in flight: the fetch tells it, and the screens hold it [row 21]", () => {
  const w = world();
  const root = finished(w); // a closed thread root, not held at the start
  for (let i = 0; i < 3; i++) w.say();
  const a = app(w);
  a.launch();
  const from = w.s.wire.items.length;
  const fresh = w.say({ thread: root.ref }); // the follow brings a member: the thread is fetched whole
  const fx = a.give(w.s.wire.push(from), 5);
  const [get] = gets(fx);
  assert.ok(get, "the thread is fetched");
  const pos = get.positions.map((p) => p.position);
  a.give(
    pos.map((p) => w.s.wire.got(get.request, p)),
    6,
  ); // the gots are in, the result is not
  const gone = a.link.drop(w.s.channel, w.s.wire.items.length);
  const after = a.give([{ type: "result", request: get.request, code: 0 }], 7);
  const told = views(after).map((v) => v.position);
  assert.deepEqual(told, [...pos, fresh.position], "the thread is told whole");
  const refs = gone.map((r) => toHex(r.name));
  for (const v of views(after))
    assert.equal(refs.includes(toHex(v.name)), false, "nothing given back is told after the drop");
  const second = a.link.drop(w.s.channel, w.s.wire.items.length).map((r) => toHex(r.name));
  for (const v of views(after))
    assert.equal(
      second.includes(toHex(v.name)),
      true,
      "what it told is held: the next drop gives it back",
    );
});

test("a drop on the space is refused: its floor and the file keys of its messages stay [row 22]", () => {
  const w = world();
  const a = app(w);
  a.launch();
  const before = a.link.floor(w.home.id);
  assert.deepEqual(a.link.drop(w.home.id, 10_000), []);
  assert.equal(a.link.floor(w.home.id), before, "the space has no floor to move");
  assert.deepEqual(a.link.drop(fill(9, 16), 10_000), [], "nor a channel nobody read");
});

// What the screens hold of a message after a relay restart (fix round 2, rows 16 and 18): a view that differs from the one the new pass makes is told
// again; an equal one is not told.
test("after a relay restart a message the screens hold unopened that the new pass opens is told again, opened; one that stays unopened is not told [row 16]", () => {
  for (const key of [true, false]) {
    const w = world();
    const late = lateEpoch(w.s);
    const sealed = w.put(w.s.alice.first, w.s.channel, late.epoch, {
      ...head("prompt"),
      to: w.s.bot.id,
    });
    const g = gate(w.s);
    const a = app(w, {}, g.on);
    a.holdRecovery(0);
    const first = a.launch();
    assert.deepEqual(
      views(first).map((v) => [v.position, v.again, v.text]),
      [[sealed.position, false, undefined]],
      "unopened at the first start",
    );
    a.drop(1);
    w.s.wire.incarnation = fill(8, 16);
    if (key) g.open(); // the new pass is the first to open with the key
    const done = a.serve(a.connect(60_000, 0, a.stubs), 60_000);
    assert.deepEqual(
      views(done).map((v) => [v.position, v.again, v.text]),
      key ? [[sealed.position, true, "{}"]] : [],
      key ? "told again, opened" : "unchanged: not told",
    );
  }
});

test("after a relay restart a message the screens hold opened that the new pass cannot open is told again, unopened [row 16]", () => {
  const w = world();
  const late = lateEpoch(w.s);
  const sealed = w.put(w.s.alice.first, w.s.channel, late.epoch, {
    ...head("prompt"),
    to: w.s.bot.id,
  });
  const g = gate(w.s);
  g.open();
  const a = app(w, {}, g.on);
  a.holdRecovery(0);
  assert.deepEqual(
    views(a.launch()).map((v) => [v.position, v.again, v.text]),
    [[sealed.position, false, "{}"]],
    "opened at the first start",
  );
  a.drop(1);
  w.s.wire.incarnation = fill(8, 16);
  g.shut(); // the new pass cannot open it
  const done = a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.deepEqual(
    views(done).map((v) => [v.position, v.again, v.text]),
    [[sealed.position, true, undefined]],
  );
});

test("a key that comes while a silent ask is in flight tells the message the screens hold unopened as opened again, once [row 16]", () => {
  const w = world();
  const late = lateEpoch(w.s);
  const sealed = w.put(w.s.alice.first, w.s.channel, late.epoch, {
    ...head("prompt"),
    to: w.s.bot.id,
  });
  const g = gate(w.s);
  const a = app(w, {}, g.on);
  a.holdRecovery(0);
  a.launch(); // held unopened
  a.drop(1);
  w.s.wire.incarnation = fill(8, 16);
  const asks = a.connect(60_000, 0, a.stubs);
  const [get] = gets(asks);
  assert.ok(get, "the position the screens hold is asked again");
  const heard = a.give(
    get.positions.map((p) => w.s.wire.got(get.request, p.position)),
    60_001,
  ); // unopened again: nothing is told, the batch is not answered
  assert.equal(views(heard).length, 0);
  a.drop(60_002);
  g.open();
  const taken = a.holdRecovery(60_003);
  const done = [...taken, ...a.serve(a.connect(120_000, 0, a.stubs), 120_000)];
  assert.deepEqual(
    views(done).map((v) => [v.position, v.again, v.text]),
    [[sealed.position, true, "{}"]],
    "told once, opened, as a message the screens hold",
  );
});

test("a start batch the relay refused moves no floor: after a restart the floor stays at the head [row 28]", () => {
  const w = world();
  for (let i = 0; i < 250; i++) w.say();
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.serve(page.effects, 1);
  assert.equal(
    a.link.floor(w.s.channel) < w.s.wire.items.length - 50,
    true,
    "a page moved the floor",
  );
  a.drop(2);
  w.s.wire.incarnation = fill(8, 16);
  a.serve(a.connect(60_000, 0, a.stubs), 60_000, 1); // every get answered 1
  assert.equal(a.link.loaded, true);
  assert.equal(
    a.link.floor(w.s.channel),
    w.s.wire.items.length,
    "no run of held messages is known",
  );
});

// An accepted case (ledger rows 13 and 26): two relay restarts before `loaded` leave the messages the first restart's silent asks never got back
// out of what the link holds. The screens still hold them (they empty a changed incarnation's channels until U4); the link forgets them.
test("two relay restarts before loaded: what the screens hold is asked again after the second [rows 13 and 26, whole threads]", () => {
  const w = world();
  for (let i = 0; i < 125; i++) finished(w);
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  const held = views(a.serve(page.effects, 1)).map((v) => v.name);
  a.drop(2);
  w.s.wire.incarnation = fill(8, 16);
  a.connect(60_000, 0, a.stubs); // the first restart: its silent asks are left unanswered
  a.drop(60_001);
  w.s.wire.incarnation = fill(9, 16);
  a.serve(a.connect(120_000, 0, a.stubs), 120_000);
  assert.equal(a.link.loaded, true);
  const gone = a.link.drop(w.s.channel, w.s.wire.items.length);
  assert.deepEqual(
    hexes(messages(gone)).sort(),
    held
      .filter((n) => (n[0] as number) * 256 + (n[1] as number) < 4000) // the states apart, as in `messages`
      .map(toHex)
      .sort(),
    "the page held before is held still",
  );
});

test("[row 29] a drop while a follow's fetch is in flight keeps the file key of the message the fetch then tells and holds", () => {
  const w = world();
  const blob = fill(57);
  const root = w.say({}, [blob]); // a closed thread root with a file, not held at the start
  for (let i = 0; i < 3; i++) w.say();
  const a = app(w);
  a.launch();
  const from = w.s.wire.items.length;
  w.say({ thread: root.ref }); // the follow brings a member: the thread is fetched whole
  const [get] = gets(a.give(w.s.wire.push(from), 5));
  assert.ok(get);
  a.give(
    get.positions.map((p) => w.s.wire.got(get.request, p.position)),
    6,
  ); // gots in, result not yet
  const known = () => {
    const open = a.link.openFile(w.s.channel, blob, new Uint8Array(0));
    return !(open.ok === false && open.error === "unknown");
  };
  assert.equal(known(), true, "the key is held once the got opened the body");
  a.link.drop(w.s.channel, w.s.wire.items.length);
  const after = a.give([{ type: "result", request: get.request, code: 0 }], 7);
  const told = views(after).filter((v) => v.position === root.position);
  assert.equal(told.length, 1, "the fetch tells the root, with its file");
  assert.equal(known(), true, "the file of a message the screens are told and hold can be opened");
});

// 5.4 (amended 2026-12-03, U4 review row 1): a drop keeps what the messages it keeps name, the closure of 5.2 walked down from them.
const hexes = (refs: Reference[]) => refs.map((r) => toHex(r.name));

test("a drop keeps the root a held member's `thread` names, and lets go of the rest below `upTo` [design 5.4, closure]", () => {
  const w = world();
  const root = w.prompt(); // a session thread started long ago
  w.bot("not-run", { re: root.ref, thread: root.ref }); // answered: not open by the stubs
  closed(w, root.ref);
  const old = Array.from({ length: 300 }, () => finished(w));
  const members = Array.from({ length: 30 }, () => w.say({ thread: root.ref })); // its newest activity
  for (let i = 0; i < 20; i++) w.say();
  const a = app(w);
  a.launch();
  const channel = w.s.channel;
  const first = a.link.page(channel, 1);
  assert.ok(typeof first === "object");
  const fx = a.settle(first.effects, 1);
  assert.ok(asked(fx).includes(root.position), "the page's closure asks the root");
  assert.ok(views(a.serve(fx, 1)).some((v) => v.position === root.position));
  const home = a.link.floor(channel); // where the history leaves a channel, and where a thread's close drops
  assert.ok(root.position < home && (members[0]?.position as number) >= home);
  const second = a.link.drop(channel, home);
  assert.deepEqual(
    second,
    [],
    "the root stays: members above are held, and the first page gave it nothing else",
  );
  const page = a.link.page(channel, 2);
  assert.ok(typeof page === "object");
  a.serve(a.settle(page.effects, 2), 2);
  const gone = hexes(messages(a.link.drop(channel, home)));
  assert.deepEqual(
    gone,
    old.slice(-75, -25).flatMap((t) => [toHex(t.ref.name), toHex(t.answer.ref.name)]),
    "an older page goes, and the root, still named by the members above, is not among it",
  );
});

test("back on the channel after a drop, the root a held member names is still held: the screens lose no row [design 5.4, closure]", () => {
  const w = world();
  const root = w.prompt();
  w.bot("not-run", { re: root.ref, thread: root.ref });
  closed(w, root.ref);
  for (let i = 0; i < 300; i++) w.say();
  for (let i = 0; i < 30; i++) w.say({ thread: root.ref });
  for (let i = 0; i < 20; i++) w.say();
  const a = app(w);
  a.launch();
  const channel = w.s.channel;
  const shown = new Set<string>(); // what the screens hold: told, and not given back
  const told = (fx: AppEffect[]) => {
    for (const v of views(fx)) shown.add(toHex(v.name));
  };
  const r = a.link.page(channel, 1);
  assert.ok(typeof r === "object");
  told(a.serve(a.settle(r.effects, 1), 1));
  for (const g of a.link.drop(channel, a.link.floor(channel))) shown.delete(toHex(g.name)); // the person left the channel
  const again = a.link.page(channel, 2); // and came back: the go's first page
  assert.ok(typeof again === "object");
  told(a.serve(a.settle(again.effects, 2), 2));
  assert.equal(shown.has(toHex(root.ref.name)), true, "the newest thread's root is on screen");
});

test("a drop keeps a prompt below `upTo` whose answer line is held above it, and the prompt whose turn a piece names [design 5.4, closure]", () => {
  const w = world();
  const plain = w.prompt(); // answered long ago, with nothing held naming it: goes
  w.bot("not-run", { re: plain.ref });
  const prompt = w.prompt();
  w.bot("not-run", { re: prompt.ref }); // its answer, below the floor too
  const part = w.prompt();
  w.bot("not-run", { re: part.ref });
  for (const t of [plain, prompt, part]) closed(w, t.ref);
  for (let i = 0; i < 300; i++) w.say();
  const line = w.bot("not-run", { re: prompt.ref }); // an answer line of the first prompt, newest
  const start = w.bot("started", { re: part.ref });
  const piece = w.bot("piece", { re: start.ref, thread: part.ref }); // a piece of `part`'s turn
  const a = app(w);
  a.launch();
  const channel = w.s.channel;
  const page = a.link.page(channel, 1);
  assert.ok(typeof page === "object");
  const fx = a.settle(page.effects, 1);
  assert.ok(asked(fx).includes(prompt.position) && asked(fx).includes(part.position));
  a.serve(fx, 1);
  assert.ok(line.position >= a.link.floor(channel) && piece.position >= a.link.floor(channel));
  assert.ok(prompt.position < a.link.floor(channel));
  const gone = hexes(a.link.drop(channel, a.link.floor(channel)));
  assert.deepEqual(gone, [], "both prompts stay under the lines that name them");
});

test("a drop keeps a two-step chain: the prompt a held answer names, and the root that prompt's `thread` names [design 5.4, closure]", () => {
  const w = world();
  const root = w.say(); // a thread root, closed
  const prompt = w.say({ ...head("prompt"), to: w.s.bot.id, thread: root.ref });
  w.bot("not-run", { re: prompt.ref, thread: root.ref });
  for (let i = 0; i < 300; i++) w.say();
  const answer = w.bot("not-run", { re: prompt.ref, thread: root.ref }); // the newest answer: names the prompt, which names the root
  const a = app(w);
  a.launch();
  const channel = w.s.channel;
  const page = a.link.page(channel, 1);
  assert.ok(typeof page === "object");
  const fx = a.settle(page.effects, 1);
  assert.ok(asked(fx).includes(prompt.position) && asked(fx).includes(root.position));
  a.serve(fx, 1);
  const home = a.link.floor(channel);
  assert.ok(answer.position >= home && prompt.position < home && root.position < home);
  assert.deepEqual(a.link.drop(channel, home), [], "the chain stays down to the root");
});

test("a thread whose root stays under its held members keeps its whole mark: the next member does not fetch it again [design 5.4, wholes]", () => {
  const w = world();
  const root = w.say(); // a closed thread root, not held at the start
  for (let i = 0; i < 3; i++) w.say();
  const a = app(w);
  a.launch();
  const from = w.s.wire.items.length;
  const member = w.say({ thread: root.ref });
  const fetch = a.give(w.s.wire.push(from), 5);
  assert.deepEqual(
    asked(fetch),
    [root.position],
    "the follow fetches the thread's root: the member came whole",
  );
  a.serve(fetch, 5);
  assert.deepEqual(a.link.drop(w.s.channel, member.position), [], "root and member stay");
  const next = w.s.wire.items.length;
  w.say({ thread: root.ref });
  const fx = a.give(w.s.wire.push(next), 6);
  assert.equal(asked(fx).includes(root.position), false, "the thread is held whole still");
});

test("a drop takes a thread whole or not at all: one message at or above `upTo` keeps all of it [design 5.4, whole threads]", () => {
  const w = world();
  const root = finished(w); // a closed thread root
  const olds = Array.from({ length: 2 }, () => w.say({ thread: root.ref }));
  for (let i = 0; i < 99; i++) w.say();
  const newer = w.say({ thread: root.ref });
  const a = app(w);
  a.launch();
  const channel = w.s.channel;
  const page = a.link.page(channel, 1);
  assert.ok(typeof page === "object");
  a.serve(a.settle(page.effects, 1), 1);
  const names = [root, ...olds, newer].map((x) => toHex(x.ref.name));
  const some = hexes(a.link.drop(channel, newer.position));
  assert.deepEqual(
    names.filter((n) => some.includes(n)),
    [],
  );
  const all = hexes(a.link.drop(channel, w.s.wire.items.length));
  assert.deepEqual(
    names.filter((n) => all.includes(n)),
    names,
  );
});

/** A field message of `by`'s of `slot` in the thread rooted at `root` (thread fields design 4), in `e` (the channel's first epoch unless told). */
const field = (w: World, by: Keyed, root: Reference, slot: FieldSlot, e = w.epoch) =>
  w.put(by, w.s.channel, e, {
    ...head(slot),
    thread: root,
  });

/**
 * A closed thread's root with fields of each sender: two titles of the bot's, its settings, a note of the app's own and one of another app of alice's; beside
 * them an ordinary edit of the bot's in the thread (the request it withdraws). Then 150 texts and, newest, a reply in the thread, so that a page of the channel reaches the root through the reply alone.
 */
function fielded(done = false) {
  const other = keyed(); // a second app of alice's
  const w = world(other);
  const root = done ? finished(w) : w.say();
  const f = {
    title1: field(w, w.s.bot, root.ref, "title"),
    title2: field(w, w.s.bot, root.ref, "title"),
    settings: field(w, w.s.bot, root.ref, "settings"),
    note: field(w, w.s.alice.first, root.ref, "note"),
    noteOther: field(w, other, root.ref, "note"),
  };
  const turn = { device: w.s.bot.id, name: fill(71, 16) }; // a turn of the bot's in the thread
  const request = w.bot("request", { re: turn, thread: root.ref });
  const withdrawn = w.bot("outcome", { re: request.ref, thread: root.ref });
  const elsewhere = w.say();
  const texts = Array.from({ length: 150 }, () => w.say());
  const reply = w.say({ thread: root.ref });
  return { w, other, root, f, request, withdrawn, elsewhere, texts, reply };
}
const newestFields = (f: ReturnType<typeof fielded>["f"]) =>
  [f.title2, f.settings, f.note, f.noteOther].map((x) => x.position);

/** Every page of `channel` asked and answered, so that the screens hold the whole channel. */
function pageAll(a: ReturnType<typeof app>, channel: Bytes, now = 1) {
  for (;;) {
    const r = a.link.page(channel, now);
    assert.ok(typeof r === "object");
    if (pages(a.serve(a.settle(r.effects, now), now))[0]?.done) return;
  }
}

test("thread fields 6.1: a channel's page that asks a message of a thread asks the whole thread, every field of it [model thread fields, whole threads]", () => {
  const { w, root, f, request, withdrawn, reply } = fielded();
  const a = app(w);
  a.launch();
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  const fx = a.settle(r.effects, 1);
  const list = asked(fx);
  const thread = [root, f.title1, ...Object.values(f), request, withdrawn].map((x) => x.position);
  for (const p of thread) assert.equal(list.includes(p), true, `${p} is asked`);
  assert.equal(gets(fx).length, 1, "one get: the screens hear of the thread together");
  const done = a.serve(fx, 1);
  const told = views(done).map((v) => v.position);
  for (const p of [...thread, reply.position]) assert.equal(told.includes(p), true);
  assert.ok(at(done, "page") > done.findLastIndex((e) => e.do === "deliver"), "with the page");
});

test("thread fields 6.1: a page the relay refused after the root's got tells nothing of the thread; the next page asks what it lacks [row 7, whole threads]", () => {
  const { w, root, f, reply } = fielded();
  const a = app(w);
  a.launch();
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  const [get] = gets(a.settle(r.effects, 1));
  assert.ok(get);
  const refused = a.give(
    [w.s.wire.got(get.request, root.position), { type: "result", request: get.request, code: 1 }],
    2,
  );
  assert.deepEqual(pages(refused), [{ page: r.page, done: false, root: undefined }]);
  assert.deepEqual(views(refused), [], "no part of a thread is told");
  const next = a.link.page(w.s.channel, 3);
  assert.ok(typeof next === "object");
  const fx = a.settle(next.effects, 3);
  const list = asked(fx);
  assert.equal(list.includes(root.position), false, "the root is held");
  assert.equal(list.includes(reply.position), true, "the page is asked again");
  for (const p of newestFields(f)) assert.equal(list.includes(p), true);
  const told = views(a.serve(fx, 3)).map((v) => v.position);
  for (const p of [root.position, reply.position, ...newestFields(f)])
    assert.equal(told.includes(p), true);
});

test("thread fields 6.1: a thread's page asks the whole thread, the superseded fields too [model L14, whole threads]", () => {
  const w = world();
  const root = w.say();
  const old = field(w, w.s.bot, root.ref, "title");
  const title = field(w, w.s.bot, root.ref, "title");
  const note = field(w, w.s.alice.first, root.ref, "note");
  const members = Array.from({ length: 120 }, () => w.say({ thread: root.ref }));
  const a = app(w);
  a.launch();
  const r = a.link.page(w.s.channel, 1, root.ref);
  assert.ok(typeof r === "object");
  assert.deepEqual(asked(a.settle(r.effects, 1)), [
    root.position,
    old.position,
    title.position,
    note.position,
    ...nth(members, 0, 120),
  ]);
});

test("thread fields 6.2: a thread taken whole holds every field message of its root: open at the start, and fetched by a live message [model L5, thread fields]", () => {
  const w = world();
  const open = w.prompt(); // never answered
  const fields = [
    field(w, w.s.bot, open.ref, "title"),
    field(w, w.s.bot, open.ref, "title"),
    field(w, w.s.alice.first, open.ref, "note"),
  ];
  const closed = w.say();
  const closedFields = [
    field(w, w.s.bot, closed.ref, "title"),
    field(w, w.s.bot, closed.ref, "work"),
  ];
  for (let i = 0; i < 150; i++) w.say();
  const a = app(w);
  const first = a.start();
  assert.deepEqual(asked(first), [open.position, ...fields.map((x) => x.position)]);
  a.serve(first);
  const from = w.s.wire.items.length;
  w.say({ thread: closed.ref });
  assert.deepEqual(asked(a.give(w.s.wire.push(from), 5)), [
    closed.position,
    ...closedFields.map((x) => x.position),
  ]);
});

test("thread fields 6.3: a drop keeps a thread's fields with it, or lets every one go [model L6, whole threads]", () => {
  const { w, root, f, request, withdrawn, reply } = fielded(true);
  const a = app(w);
  a.launch();
  pageAll(a, w.s.channel);
  const channel = w.s.channel;
  const name = (x: { ref: Reference }) => toHex(x.ref.name);
  const thread = [reply, root, ...Object.values(f), request, withdrawn];
  const gone = hexes(a.link.drop(channel, reply.position));
  for (const x of thread) assert.equal(gone.includes(name(x)), false, "kept with the reply");
  const all = hexes(a.link.drop(channel, w.s.wire.items.length));
  for (const x of thread) assert.equal(all.includes(name(x)), true, "dropped with the thread");
});

test("thread fields 6.3: a drop while a page that asks a thread is in flight keeps all of it: once the page is told, the root and its title are held [a drop mid-page]", () => {
  const w = world();
  const root = w.say();
  for (let i = 0; i < 150; i++) w.say();
  w.say({ thread: root.ref });
  const a = app(w);
  a.launch();
  const from = w.s.wire.items.length;
  const title = field(w, w.s.bot, root.ref, "title");
  assert.deepEqual(views(a.give(w.s.wire.push(from), 5)), [], "a title alone brings nothing");
  const r = a.link.page(w.s.channel, 6);
  assert.ok(typeof r === "object");
  const fx = a.settle(r.effects, 6);
  assert.equal(asked(fx).includes(root.position), true);
  assert.equal(asked(fx).includes(title.position), true, "the title comes with its thread");
  const gone = hexes(a.link.drop(w.s.channel, title.position + 1));
  assert.equal(gone.includes(toHex(title.ref.name)), false);
  const done = a.serve(fx, 7);
  for (const p of [root.position, title.position])
    assert.equal(
      views(done).some((v) => v.position === p),
      true,
    );
  const again = a.link.page(w.s.channel, 8);
  assert.ok(typeof again === "object");
  assert.equal(asked(a.settle(again.effects, 8)).includes(title.position), false, "still held");
});

test("thread fields 6.4: a live field message asks no thread: of a thread not held it is let go and comes with the thread; of a thread held it is told at once; an edit, which is no field, still asks its thread [model L5, whole threads]", () => {
  const w = world();
  const root = w.say();
  const old = field(w, w.s.bot, root.ref, "title");
  const settings = field(w, w.s.bot, root.ref, "settings");
  const elsewhere = w.say();
  const answered = w.say({ thread: elsewhere.ref });
  for (let i = 0; i < 150; i++) w.say();
  w.say({ thread: root.ref });
  const a = app(w);
  a.launch();
  let from = w.s.wire.items.length;
  const title = field(w, w.s.bot, root.ref, "title");
  const live = a.give(w.s.wire.push(from), 5);
  assert.deepEqual(views(live), [], "not told alone");
  assert.deepEqual(asked(live), [], "the thread is not fetched");
  const r = a.link.page(w.s.channel, 6);
  assert.ok(typeof r === "object");
  const fx = a.settle(r.effects, 6);
  const list = asked(fx);
  assert.equal(list.includes(root.position), true);
  assert.equal(list.includes(settings.position), true);
  for (const p of [old.position, title.position])
    assert.equal(list.includes(p), true, "every field of the thread");
  a.serve(fx, 6);
  from = w.s.wire.items.length;
  const work = field(w, w.s.bot, root.ref, "work");
  const held = a.give(w.s.wire.push(from), 7);
  assert.deepEqual(
    views(held).map((v) => v.position),
    [work.position],
  );
  assert.deepEqual(asked(held), [], "with the root held the field is held alone");
  from = w.s.wire.items.length;
  w.bot("change", {
    thread: elsewhere.ref,
    re: { device: w.s.bot.id, name: fill(70, 16) },
  });
  assert.deepEqual(
    asked(a.give(w.s.wire.push(from), 8)),
    [elsewhere.position, answered.position],
    "no field: its thread is fetched whole, as before",
  );
});

test("thread fields 6.5: after a relay restart the start set asks again what the screens held and the newest unheld field of each slot and sender of each root it asks, one written while the relay was down included [model L5, L6, thread fields]", () => {
  const { w, other, root, f, reply } = fielded();
  const a = app(w);
  a.launch();
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  a.serve(a.settle(r.effects, 1), 1); // the root and its newest fields are held
  a.drop(2);
  w.s.wire.incarnation = fill(8, 16);
  const title = field(w, w.s.bot, root.ref, "title");
  const note = field(w, other, root.ref, "note");
  const fx = a.connect(60_000, 0, a.stubs);
  const list = asked(fx);
  for (const p of [root.position, reply.position, f.title2.position, f.settings.position])
    assert.equal(list.includes(p), true, `the held ${p} is asked again`);
  assert.equal(list.includes(title.position), true, "the title written while the relay was down");
  assert.equal(list.includes(note.position), true, "and the other app's new note");
  assert.equal(list.includes(f.title1.position), true, "the thread whole");
  const done = a.serve(fx, 60_000);
  assert.deepEqual(
    views(done)
      .map((v) => v.position)
      .sort((x, y) => x - y),
    [title.position, note.position],
    "the new fields alone are told: what the screens held is asked again silently",
  );
  assert.equal(has(done, "loaded"), true);
});

test("thread fields 6.6: a title written on each old thread and a note are no seed of the channel's newest page and take none of its 100 places: no old root is asked; paging back brings each thread whole and ends [model thread fields 6 point 6]", () => {
  const w = world();
  const roots = Array.from({ length: 30 }, () => w.say());
  const first = roots[0] as (typeof roots)[number];
  const older = Array.from({ length: 75 }, () => w.say());
  const superseded = field(w, w.s.bot, first.ref, "title"); // between ordinary messages
  const newer = Array.from({ length: 75 }, () => w.say());
  const titles = roots.map((r) => field(w, w.s.bot, r.ref, "title")); // one title per old thread, as the backfill writes them
  const note = field(w, w.s.alice.first, first.ref, "note");
  const texts = [...older, ...newer].map((x) => x.position);
  const a = app(w);
  a.launch();
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  const fx = a.settle(r.effects, 1);
  assert.deepEqual(
    asked(fx),
    texts.slice(-100),
    "the newest 100 ordinary messages: no field and no old root",
  );
  assert.deepEqual(
    pages(a.serve(fx, 1)).map((p) => p.done),
    [false],
  );
  assert.equal(a.link.floor(w.s.channel), texts.at(-100));
  const next = a.link.page(w.s.channel, 2);
  assert.ok(typeof next === "object");
  const fx2 = a.settle(next.effects, 2);
  assert.deepEqual(asked(fx2), [
    ...roots.map((x) => x.position),
    ...texts.slice(0, 50),
    superseded.position,
    ...titles.map((x) => x.position),
    note.position,
  ]);
  assert.deepEqual(
    pages(a.serve(fx2, 2)).map((p) => p.done),
    [true],
    "nothing is left to ask",
  );
  const last = a.link.page(w.s.channel, 3);
  assert.ok(typeof last === "object");
  const fx3 = a.settle(last.effects, 3);
  assert.deepEqual(asked(fx3), []);
  assert.deepEqual(
    pages(a.serve(fx3, 3)).map((p) => p.done),
    [true],
  );
});

test("thread fields 6.6: a note written now keeps its whole thread below the bound [whole threads]", () => {
  const w = world();
  const root = w.say();
  const title = field(w, w.s.bot, root.ref, "title");
  const texts = Array.from({ length: 150 }, () => w.say());
  const a = app(w);
  a.launch();
  pageAll(a, w.s.channel);
  const from = w.s.wire.items.length;
  const note = field(w, w.s.alice.first, root.ref, "note");
  assert.deepEqual(
    views(a.give(w.s.wire.push(from), 5)).map((v) => v.position),
    [note.position],
  );
  const gone = hexes(a.link.drop(w.s.channel, (texts[0] as (typeof texts)[number]).position));
  for (const x of [root, title, note]) assert.equal(gone.includes(toHex(x.ref.name)), false);
});

test("thread fields 6.6: a thread's page takes no field as a seed, and 100 ordinary messages over a superseded field are the channel's last page: told done, and the next asks nothing [model thread fields 6 point 6]", () => {
  const w = world();
  const root = w.say();
  const old = field(w, w.s.bot, root.ref, "title");
  const title = field(w, w.s.bot, root.ref, "title");
  const texts = Array.from({ length: 100 }, () => w.say());
  const a = app(w);
  a.launch();
  const thread = a.link.page(w.s.channel, 1, root.ref);
  assert.ok(typeof thread === "object");
  const fx = a.settle(thread.effects, 1);
  assert.deepEqual(asked(fx), [root.position, old.position, title.position]);
  a.serve(fx, 1);
  const r = a.link.page(w.s.channel, 2);
  assert.ok(typeof r === "object");
  const fx2 = a.settle(r.effects, 2);
  assert.deepEqual(
    asked(fx2),
    texts.map((x) => x.position),
  );
  assert.deepEqual(
    pages(a.serve(fx2, 2)).map((p) => p.done),
    [true],
    "the older title alone is left: nothing older to ask",
  );
  const again = a.link.page(w.s.channel, 3);
  assert.ok(typeof again === "object");
  assert.deepEqual(asked(a.settle(again.effects, 3)), []);
  assert.equal(old.position < title.position, true);
});

test("thread fields 6.6: after a relay restart a field stub that is not asked does not stop the floor's run: a superseded field among the held messages and a field written while the relay was down on a root not held [model thread fields 6 point 6; row 8]", () => {
  const w = world();
  const root = w.say();
  const older = Array.from({ length: 150 }, () => w.say());
  field(w, w.s.bot, root.ref, "title"); // among the messages the first page holds, its root not held
  for (let i = 0; i < 50; i++) w.say();
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.serve(page.effects, 1);
  const floor = a.link.floor(w.s.channel);
  assert.equal(floor, (older[100] as (typeof older)[number]).position);
  a.drop(2);
  const title = field(w, w.s.bot, root.ref, "title"); // the newest stub, not asked: its root is not held
  w.s.wire.incarnation = fill(8, 16);
  const fx = a.connect(60_000, 0, a.stubs);
  assert.equal(asked(fx).includes(title.position), false);
  a.serve(fx, 60_000);
  assert.equal(a.link.loaded, true);
  assert.equal(a.link.floor(w.s.channel), floor, "the floor is where the held messages begin");
});

test("thread fields 7: the view of a field message carries its slot and its sender's kind of device, opened or not; any other message carries none [thread fields]", () => {
  const w = world();
  const root = w.say();
  const title = field(w, w.s.bot, root.ref, "title");
  const note = field(w, w.s.alice.first, root.ref, "note");
  const edit = w.bot("change", { re: { device: w.s.bot.id, name: fill(8, 16) }, thread: root.ref });
  const late = lateEpoch(w.s);
  const sealed = field(w, w.s.bot, root.ref, "work", late.epoch);
  const a = app(w);
  a.launch();
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  const told = new Map(views(a.serve(a.settle(r.effects, 1), 1)).map((v) => [v.position, v]));
  assert.deepEqual(told.get(title.position)?.field, { slot: "title", senderKind: "bot" });
  assert.deepEqual(told.get(note.position)?.field, { slot: "note", senderKind: "app" });
  const unopened = told.get(sealed.position);
  assert.equal(unopened?.text, undefined, "no key for its epoch");
  assert.deepEqual(unopened?.field, { slot: "work", senderKind: "bot" });
  for (const p of [root.position, edit.position])
    assert.equal(told.get(p)?.field, undefined, `${p} is no field`);
});

test("thread fields 5: the app's outbox sends a field draft as any message, and the relay's check takes it from an app [thread fields, design probe]", () => {
  const w = world();
  const root = w.say();
  const a = app(w);
  a.launch();
  const draft = fieldDraft(root.ref, { slot: "note", note: "why" });
  assert.ok(draft.ok);
  const sent = a.link.send(w.s.channel, draft.value, 2);
  assert.ok(typeof sent === "object", `sent, not ${sent}`);
  const submit = sentFrames(a.settle(sent.effects, 2)).find(
    (x): x is Sent<"submit"> => x.type === "submit",
  );
  assert.ok(submit);
  const verdict = messageChecker(platform, w.s.epochs, [w.s.log], false)(submit.signed, submit.sig);
  assert.ok(verdict.ok, JSON.stringify(verdict));
  const h = verdict.value.message.header;
  assert.equal(rowOf(h), "note");
  assert.deepEqual(h.thread, root.ref);
  assert.equal(fieldSlot(h), "note");
});

// Thread state (design 5): after `loaded` the link reads every thread's state, then the digest of each that is not `done`.

/**
 * Seven threads whose root prompts were answered, all older than the first page: `open` (no state: MANY + 2 replies, one more that
 * names the first of them, two titles), `shut` (`done`), `checked` (`verify`), `odd` (a value this app does not know), `botted` (a
 * `done` its bot wrote), `back` (`done` by the app, then `active` by another of alice's) and `gone` (`verify`, then deleted).
 */
function stated() {
  const other = keyed(); // a second app of alice's
  const w = world(other);
  const thread = () => {
    const root = w.prompt();
    return { ...root, answer: w.bot("not-run", { re: root.ref, thread: root.ref }) };
  };
  const [open, shut, checked, odd, botted, back, gone] = [
    thread(),
    thread(),
    thread(),
    thread(),
    thread(),
    thread(),
    thread(),
  ];
  const titles = [field(w, w.s.bot, open.ref, "title"), field(w, w.s.bot, open.ref, "title")];
  const replies = Array.from({ length: MANY + 2 }, () => w.say({ thread: open.ref }));
  const naming = w.say({
    ...head("change"),
    thread: open.ref,
    re: (replies[0] as { ref: Reference }).ref,
  });
  const me = w.s.alice.first;
  const state = {
    shut: stateField(w, me, shut.ref, "done"),
    checked: stateField(w, me, checked.ref, "verify"),
    odd: stateField(w, me, odd.ref, { raw: '{"state":"later"}' }),
    botted: stateField(w, w.s.bot, botted.ref, "done"),
    back: stateField(w, me, back.ref, "done"),
    backOther: stateField(w, other, back.ref, "active"),
    gone: stateField(w, me, gone.ref, "verify"),
  };
  deletes(w, [gone.ref]);
  for (let i = 0; i < 150; i++) w.say();
  const t = { open, shut, checked, odd, botted, back, gone };
  const { gone: _, ...read } = state;
  const stateAt = Object.values(read).map((x) => x.position);
  // `open` whole: its root, its answer, both titles and every reply.
  const openThread = [open, open.answer, ...titles, ...replies, naming].map((x) => x.position);
  const threadsAt = [
    ...openThread,
    ...[checked, odd, botted, back].flatMap((x) => [x.position, x.answer.position]),
  ];
  return { w, other, t, titles, replies, naming, state, stateAt, openThread, threadsAt };
}
const sorted = (positions: number[]) => [...positions].sort((a, b) => a - b);
/** The relay answers the `get`s in `fx` and no other: each position whole and result 0, or result `code` alone. */
const answers = (a: ReturnType<typeof app>, w: World, fx: AppEffect[], code: 0 | 1 = 0, now = 1) =>
  gets(fx).flatMap((g) =>
    a.give(
      [
        ...(code ? [] : g.positions.map((p) => w.s.wire.got(g.request, p.position))),
        { type: "result", request: g.request, code },
      ],
      now,
    ),
  );
const told = (fx: AppEffect[]) => fx.filter((e) => e.do === "states").length;

test("thread state 5.1, 5.2, 5.5 and 5.6: loaded does not wait; then the newest state of each sender of every thread, then each thread not done for an app, whole, then states [model, thread state 5, whole threads]", () => {
  const { w, t, state, stateAt, threadsAt } = stated();
  const a = app(w);
  const first = a.start();
  assert.equal(has(first, "loaded"), true, "nothing of an old thread is in the start set");
  // The deleted thread's root is a stub, the relay's word: it is asked like any other, and its gots are covered (stub headers design 2.2).
  assert.deepEqual(
    sorted(asked(first)),
    sorted([...stateAt, state.gone.position]),
    "the states alone",
  );
  const second = answers(a, w, first);
  assert.equal(told(second), 0, "the open threads are owed");
  assert.deepEqual(
    sorted(asked(second)),
    sorted([...threadsAt, t.gone.position, t.gone.answer.position]),
  );
  const done = a.serve(second, 1);
  const unshown = [state.shut.position, state.botted.position]; // a bot writes no state: its `done` is refused
  assert.deepEqual(
    sorted(views(done).map((v) => v.position)),
    sorted([...stateAt.filter((p) => !unshown.includes(p)), ...threadsAt]),
    "the done thread's state is read and let go: it comes with its thread",
  );
  assert.equal(told(done), 1);
  assert.ok(at(done, "states") > done.findLastIndex((e) => e.do === "deliver"));
});

test("thread state 5.2: states is never told when the relay refuses an ask of the states or of the digests; the digests are asked all the same", () => {
  for (const refused of ["states", "digests"] as const) {
    const { w, t } = stated();
    const a = app(w);
    const first = a.start();
    const second = answers(a, w, first, refused === "states" ? 1 : 0);
    assert.ok(asked(second).includes(t.open.position), `${refused}: the digests are asked`);
    if (refused === "states")
      assert.ok(asked(second).includes(t.shut.position), "a state not held leaves its thread open");
    const done = answers(a, w, second, refused === "digests" ? 1 : 0);
    assert.equal(told([...second, ...done, ...a.serve(done, 1)]), 0, refused);
  }
});

test("thread state 5.2: states waits for a digest that a page already asked", () => {
  const { w, t } = stated();
  const a = app(w);
  const first = a.start();
  const page = a.link.page(w.s.channel, 1, t.open.ref);
  assert.ok(typeof page === "object");
  const paged = a.settle(page.effects, 1);
  const second = answers(a, w, first);
  assert.equal(asked(second).includes(t.open.position), false, "the page asks it");
  const rest = answers(a, w, second);
  assert.equal(told([...rest, ...a.serve(rest, 1)]), 0, "the page's get is owed");
  assert.equal(told(answers(a, w, paged)), 1);
});

test("thread state 5.3: a drop keeps every thread not done whole and lets a done one go whole [whole threads]", () => {
  const { w, t, state, stateAt, threadsAt } = stated();
  const a = app(w);
  a.launch();
  pageAll(a, w.s.channel);
  const gone = hexes(a.link.drop(w.s.channel, w.s.wire.items.length));
  const nameAt = (position: number) => toHex(decodedName(w, position));
  for (const p of [...threadsAt, ...stateAt.filter((p) => p !== state.shut.position)])
    assert.equal(gone.includes(nameAt(p)), false, `position ${p} stays`);
  for (const p of [t.shut.position, t.shut.answer.position, state.shut.position])
    assert.equal(gone.includes(nameAt(p)), true, `${p} of the done thread goes`);
});

test("thread state 5.4: a state that arrives live asks the thread it opens, whole, and nothing for one that stays done or is held; a thread it closes goes at the next drop", () => {
  const { w, t, state } = stated();
  const a = app(w);
  a.launch();
  const me = w.s.alice.first;
  const push = (root: Reference, value: WorkState) => {
    const from = w.s.wire.items.length;
    stateField(w, me, root, value);
    return a.give(w.s.wire.push(from), 6);
  };
  const again = w.s.wire.items.length;
  assert.deepEqual(asked(push(t.shut.ref, "done")), [], "still done");
  const opened = push(t.shut.ref, "active");
  assert.deepEqual(
    sorted(asked(opened)),
    sorted([t.shut.position, t.shut.answer.position, state.shut.position, again]),
  );
  assert.ok(views(a.serve(opened, 6)).some((v) => v.position === t.shut.position));
  assert.deepEqual(asked(push(t.open.ref, "done")), [], "nothing to ask, and nothing dropped yet");
  assert.deepEqual(asked(push(t.gone.ref, "active")), [], "a deleted thread");
  const gone = hexes(a.link.drop(w.s.channel, w.s.wire.items.length));
  assert.equal(gone.includes(toHex(t.open.ref.name)), true, "closed: the drop lets it go");
  assert.equal(gone.includes(toHex(t.shut.ref.name)), false, "open: it stays");
});

test("thread state 5.4: a state that arrives live while the open threads are asked asks its own", () => {
  const { w, t, state } = stated();
  const a = app(w);
  const second = answers(a, w, a.start());
  const from = w.s.wire.items.length;
  stateField(w, w.s.alice.first, t.shut.ref, "verify");
  const live = a.give(w.s.wire.push(from), 6);
  assert.deepEqual(
    sorted(asked(live)),
    sorted([t.shut.position, t.shut.answer.position, state.shut.position]),
  );
  assert.ok(second);
});

test("thread state 5.7: after a relay restart states is told again, with the states written meanwhile and the digests they open, and nothing of the round the restart cut", () => {
  const { w, t } = stated();
  const a = app(w);
  const first = a.start();
  assert.ok(asked(first).length, "the restart cuts the ask of the states");
  a.drop(1);
  stateField(w, w.s.alice.first, t.shut.ref, "active");
  w.s.wire.incarnation = fill(8, 16);
  const fx = a.connect(60_000, 0, a.stubs);
  assert.equal(told(fx), 0);
  const done = a.serve(fx, 60_000);
  assert.equal(told(done), 1);
  assert.ok(views(done).some((v) => v.position === t.shut.position));
  a.drop(60_001);
  w.s.wire.incarnation = fill(9, 16);
  const again = a.serve(a.connect(120_000, 0, a.stubs), 120_000);
  assert.equal(told(again), 1, "told once per start");
  assert.equal(views(again).length, 0, "what is held is not told twice");
});

/**
 * `count` threads, each no longer than its digest, then more channel messages than a page holds: by default open ones, more than
 * the window's gets can ask at once; with `done` each closed by its state.
 */
function crowded({ count = 130, replies = MANY - 1, done = false, after = 120 } = {}) {
  const w = world();
  const threads = Array.from({ length: count }, () => {
    const root = w.prompt();
    w.bot("not-run", { re: root.ref, thread: root.ref }); // answered: the start set leaves it
    for (let i = 0; i < replies; i++) w.say({ thread: root.ref });
    if (done) stateField(w, w.s.alice.first, root.ref, "done");
    return root;
  });
  const lines = Array.from({ length: after }, () => w.say());
  return { w, threads, lines };
}
/** The relay answers one `get` whole: what the link does then. */
const answerOne = (a: ReturnType<typeof app>, w: World, g: Sent<"get">) =>
  a.give(
    [
      ...g.positions.map((p) => w.s.wire.got(g.request, p.position)),
      { type: "result", request: g.request, code: 0 },
    ],
    1,
  );

test("thread state 5.2: a page and a search asked while digests wait their turn go before them: the first screen does not wait for old threads [thread state 8]", () => {
  const { w, lines } = crowded();
  const a = app(w);
  const [one, two] = gets(a.start());
  assert.ok(one && two);
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  assert.deepEqual(asked(a.settle(page.effects, 1)), [], "the window is full");
  const next = asked(answerOne(a, w, one));
  assert.ok(next.includes(lines.at(-1)?.position as number), "the page's get takes the slot");
  const search = a.link.searchOpen(1, [lines[0]?.position as number], 1);
  assert.ok(typeof search === "object");
  assert.deepEqual(asked(a.settle(search.effects, 1)), [], "the window is full");
  assert.deepEqual(asked(answerOne(a, w, two)), [lines[0]?.position], "then the search's");
});

test("thread state 5.2: a page asked while states wait their turn goes before them", () => {
  const { w, lines } = crowded({ count: 1100, replies: 0, done: true });
  const a = app(w);
  const [one] = gets(a.start());
  assert.ok(one);
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  assert.deepEqual(asked(a.settle(page.effects, 1)), [], "the window is full");
  assert.ok(asked(answerOne(a, w, one)).includes(lines.at(-1)?.position as number));
});

test("thread state 5.2: a page of a thread whose digest waits its turn brings it forward and ends after its messages", () => {
  const { w, threads } = crowded();
  const oldest = threads[0] as (typeof threads)[number];
  const a = app(w);
  const [one] = gets(a.start());
  assert.ok(one);
  const page = a.link.page(w.s.channel, 1, oldest.ref);
  assert.ok(typeof page === "object");
  const paged = a.settle(page.effects, 1);
  assert.equal(has(paged, "page"), false, "its messages are owed");
  const next = answerOne(a, w, one);
  assert.ok(asked(next).includes(oldest.position), "its digest's get takes the slot");
  assert.equal(has(next, "page"), false);
  const done = a.serve([...paged, ...next], 1);
  assert.ok(views(done).some((v) => v.position === oldest.position));
  const root = done.findIndex(
    (e) => e.do === "deliver" && e.out.do === "message" && e.out.position === oldest.position,
  );
  assert.ok(at(done, "page") > root);
});

test("thread state 5.2: a live message of a thread whose digest waits its turn brings the digest forward", () => {
  const { w, threads } = crowded();
  const oldest = threads[0] as (typeof threads)[number];
  const a = app(w);
  const [one] = gets(a.start());
  assert.ok(one);
  const from = w.s.wire.items.length;
  w.say({ thread: oldest.ref });
  assert.deepEqual(asked(a.give(w.s.wire.push(from), 6)), [], "the window is full");
  assert.ok(asked(answerOne(a, w, one)).includes(oldest.position));
});

test("thread state 5.2: a page whose messages another page or a live message already brought forward ends after them all the same", () => {
  for (const by of ["a page", "a live message"] as const) {
    const { w, threads } = crowded();
    const [t0, t1] = threads as [(typeof threads)[number], (typeof threads)[number]];
    const a = app(w);
    assert.ok(gets(a.start()).length);
    if (by === "a page") {
      const page = a.link.page(w.s.channel, 1, t0.ref);
      assert.ok(typeof page === "object");
      a.settle(page.effects, 1);
    } else {
      const from = w.s.wire.items.length;
      w.say({ thread: t0.ref });
      a.give(w.s.wire.push(from), 6);
    }
    const page = a.link.page(w.s.channel, 7, t1.ref);
    assert.ok(typeof page === "object");
    assert.equal(has(a.settle(page.effects, 7), "page"), false, by);
  }
});

test("thread state 5.2: a page waits for the states of its own threads, not for every thread's", () => {
  const { w } = crowded({ count: 1100, replies: 0, done: true, after: 0 });
  const a = app(w);
  const [one] = gets(a.start());
  assert.ok(one);
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.settle(page.effects, 1);
  const [own] = gets(answerOne(a, w, one));
  assert.ok(own);
  assert.equal(has(answerOne(a, w, own), "page"), true);
});

test("thread state 5.3: a channel whose last page says nothing older is left is held whole: a drop takes nothing of a thread set done afterwards, which no page would ask again", () => {
  const w = world();
  const root = w.prompt();
  w.bot("not-run", { re: root.ref, thread: root.ref });
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  const ended = a.serve(a.settle(page.effects, 1), 1).find((e) => e.do === "page");
  assert.ok(ended?.do === "page" && ended.done);
  assert.equal(a.link.floor(w.s.channel), 0);
  const from = w.s.wire.items.length;
  stateField(w, w.s.alice.first, root.ref, "done");
  a.serve(a.give(w.s.wire.push(from), 6), 6);
  assert.deepEqual(a.link.drop(w.s.channel, a.link.floor(w.s.channel)), []);
});

/** What the store holds after `writes`, each answered `true`: the ids and items from each write's `from`, and the rest from the last. */
function storedOf(writes: readonly AppPersist[]): Stored {
  const ids: Bytes[] = [];
  const items: KeptItem[] = [];
  let incarnation: Bytes | undefined;
  for (const p of writes) {
    ids.length = p.kept.from;
    ids.push(...idList(p.kept.ids));
    items.length = p.kept.itemsFrom;
    items.push(...itemList(p.kept.items));
    incarnation = p.incarnation ?? incarnation;
  }
  const last = writes.at(-1)?.kept;
  return {
    ids: idRecords(ids),
    items: itemRecords(items),
    head: last?.head,
    putBack: false,
    fed: last?.fed ?? [],
    incarnation,
    fault: false,
  };
}

/**
 * A closed thread the start set does not hold, where `x` is named by a deletion placed at the start and `link` names `x` by `re`:
 * `link` stays a stub until a page of the thread brings it, so what names `link` in the thread is not known to be covered before.
 */
function throughLink() {
  const w = world();
  const root = w.say();
  const x = w.say({ thread: root.ref }); // the message the deletion names
  const link = w.say({ ...head("change"), thread: root.ref, re: x.ref });
  for (let i = 0; i < 150; i++) w.say();
  deletes(w, [x.ref]);
  return { w, x, link, root };
}

test("a live message whose chain to a deletion runs through a stub is never told: the stub's word hides it, and a page reads the link (messages design 8)", () => {
  const { w, link, root } = throughLink();
  const a = app(w);
  a.launch();
  const from = w.s.wire.items.length;
  const m = w.say({ ...head("change"), thread: root.ref, re: link.ref });
  const names = (fx: AppEffect[]) => views(fx).map((v) => toHex(v.name));
  const given = a.give(w.s.wire.push(from), 1);
  const live = a.serve(given, 1);
  assert.equal(names([...given, ...live]).includes(toHex(m.ref.name)), false, "never told");
  const page = a.link.page(w.s.channel, 2, root.ref);
  assert.ok(typeof page === "object");
  const read = a.serve(a.settle(page.effects, 2), 2);
  assert.ok(asked([...page.effects, ...read]).includes(link.position), "the page reads the link");
  assert.equal(names(read).includes(toHex(m.ref.name)), false, "nor by the page");
});

test("an outbox item a page's message makes covered leaves the outbox only once a persist stored its name: a stop between the two writes loses nothing, and the next start drops it again [model L16]", () => {
  const { w, link, root } = throughLink();
  const a = app(w);
  a.launch();
  const draft = { ...head("change"), content: "{}", re: link.ref, thread: root.ref };
  const sent = a.link.send(w.s.channel, draft, 1);
  assert.ok(typeof sent === "object", "its link is a stub: nothing refuses it");
  a.settle(sent.effects, 1); // submitted, and never answered: it stays in the outbox
  const o = toHex(sent.name);
  const holds = (outbox: (typeof a.outWrites)[number] | undefined) =>
    (outbox?.channels ?? []).some((c) => c.items.some((i) => toHex(i.name) === o));
  assert.ok(holds(a.outWrites.at(-1)));
  a.hold(true); // the store does not answer the outbox's next write: the app stops before it
  const page = a.link.page(w.s.channel, 2, root.ref);
  assert.ok(typeof page === "object");
  const fx = a.serve(a.settle(page.effects, 2), 2);
  const stored = fx.findIndex(
    (e) => e.do === "persist" && e.what.kept.fed.some((f) => toHex(f.name) === o),
  );
  const write = fx.findIndex((e) => e.do === "write" && !holds(e.outbox));
  assert.ok(stored >= 0, "its name is stored");
  assert.ok(write > stored, "before the outbox's write that drops it");
  assert.equal(
    fx.slice(0, stored).some((e) => e.do === "write"),
    false,
    "no write of the outbox before it",
  );
  // The stop: the store holds the name, and the outbox it held before.
  const again = app(w, { stored: storedOf(a.writes), outbox: a.outWrites.at(-2) });
  assert.ok(holds(a.outWrites.at(-2)));
  const restarted = again.launch();
  assert.ok(again.outWrites.length > 0);
  assert.equal(holds(again.outWrites.at(-1)), false, "dropped again at the deletion read");
  const submitted = sentFrames(restarted).flatMap((f) => {
    if (f.type !== "submit") return [];
    const m = decodeMessage(f.signed);
    return m.ok ? [toHex(m.value.header.name)] : [];
  });
  assert.equal(submitted.includes(o), false, "and never sent");
});

test("a persist of a dropped item's name that fails keeps the outbox's write held until the next rest's persist stores it (case A16) [model L16]", () => {
  const { w, link, root } = throughLink();
  const a = app(w);
  a.launch();
  const draft = { ...head("change"), content: "{}", re: link.ref, thread: root.ref };
  const sent = a.link.send(w.s.channel, draft, 1);
  assert.ok(typeof sent === "object");
  a.settle(sent.effects, 1);
  const o = toHex(sent.name);
  const carries = (p: AppPersist) => p.kept.fed.some((f) => toHex(f.name) === o);
  let failed = false;
  a.failWrites((p) => {
    if (failed || !carries(p)) return false;
    failed = true;
    return true;
  });
  const page = a.link.page(w.s.channel, 2, root.ref);
  assert.ok(typeof page === "object");
  const fx = a.serve(a.settle(page.effects, 2), 2);
  assert.ok(failed, "the first persist of the name failed");
  assert.equal(has(fx, "write"), false, "the outbox's write waits");
  assert.equal(has(fx, "close"), true, "the link drops the connection");
  const writes = a.writes.length;
  const back = a.serve(a.connect(60_000, 0), 60_000);
  const persisted = back.findIndex((e) => e.do === "persist" && carries(e.what));
  const write = back.findIndex((e) => e.do === "write");
  assert.ok(a.writes.length > writes);
  assert.ok(
    persisted >= 0 && write > persisted,
    "the rest's persist carries it, then the write goes",
  );
});

// ---- A channel the app cannot read (design 2026-12-22): one hostile message must not stop the app or drop the connection ----

/**
 * Seam: the stub of `bad` at `position` throws when `field` is read, as F5's `to` did. On the stub's header, or on the stub itself with `on: "stub"`;
 * with `during`, only while a function whose name it matches is on the stack, to reach one step of the link alone.
 * `Reading.headers` never throws: the throw is in the analysis that reads the field.
 */
function hostile(
  bad: Bytes,
  position: number,
  field: string,
  { on = "header", during }: { on?: "header" | "stub"; during?: RegExp } = {},
) {
  const orig = Reading.prototype.headers;
  const lists = new WeakMap<object, unknown>();
  const wrapped = new WeakMap<object, unknown>();
  const trap = (name: string) => (t: object, k: string | symbol) => {
    if (k === name && (!during || during.test(String(new Error().stack))))
      throw new TypeError("hostile header");
    return Reflect.get(t, k);
  };
  Reading.prototype.headers = function (this: Reading, channel: Bytes) {
    const heads = orig.call(this, channel);
    if (toHex(channel) !== toHex(bad)) return heads;
    let out = lists.get(heads);
    if (!out) {
      out = new Proxy(heads as unknown as object, {
        get: (t, k, r) => {
          const v = Reflect.get(t, k, r) as Stub | undefined;
          if (typeof k !== "string" || !/^[0-9]+$/.test(k) || !v || v.position !== position)
            return v;
          let w = wrapped.get(v);
          if (!w) {
            w =
              on === "stub"
                ? new Proxy(v, { get: trap(field) })
                : { ...v, h: new Proxy(v.h, { get: trap(field) }) };
            wrapped.set(v, w);
          }
          return w;
        },
      });
      lists.set(heads, out);
    }
    return out as typeof heads;
  };
  return () => {
    Reading.prototype.headers = orig;
  };
}

/** The world with a second conversation channel, `other`, and a writer of the owner's text in it. */
function twoChannels() {
  const w = world();
  const other = addChannel(w.s, fill(6, 16));
  const otherEpoch = other.epoch();
  const say = (over: Partial<MessageHeader> = {}) =>
    w.put(w.s.alice.first, other.id, otherEpoch as Parameters<World["put"]>[2], {
      ...head("text"),
      ...over,
    });
  /** A prompt of the owner's in `other`, open: the start asks it. */
  const ask = () => say({ ...head("prompt"), to: w.s.bot.id });
  return { w, other: other.id, say, ask };
}

const unreadableOf = (fx: AppEffect[]) =>
  fx.flatMap((e) => (e.do === "channels-unreadable" ? [e.channels.map(toHex)] : []));
const lastComing = (fx: AppEffect[]) =>
  fx.findLast((e) => e.do === "coming") as Extract<AppEffect, { do: "coming" }> | undefined;
const comingIn = (fx: AppEffect[], channel: Bytes) =>
  !!lastComing(fx)?.channels.some((c) => toHex(c) === toHex(channel));
const noThrow = <T>(what: string, call: () => T): T => {
  try {
    return call();
  } catch (error) {
    assert.fail(
      `${what} threw: ${String((error as Error)?.stack)
        .split("\n")
        .slice(0, 6)
        .join(" | ")}`,
    );
  }
};

/** A broken channel and a sound one, the link started and loaded; the hostile stub is the prompt of the broken one, its field read from now on. */
function afterLoaded(field = "thread", on: "header" | "stub" = "header") {
  const t = twoChannels();
  const { w } = t;
  const open = w.prompt();
  w.bot("not-run", { re: open.ref, thread: open.ref });
  const fine = t.ask();
  const a = app(w);
  const fx = a.launch();
  assert.equal(has(fx, "loaded"), true);
  const undo = hostile(w.s.channel, open.position, field, { on });
  return { ...t, a, open, fine, fx, undo };
}

test("unreadable channel 1: the start reaches loaded with the other channel read, and the effect lists the broken one", () => {
  const { w, ask } = twoChannels();
  const open = w.prompt();
  w.bot("not-run", { re: open.ref, thread: open.ref });
  const bad = w.bot("text");
  const fine = ask();
  const undo = hostile(w.s.channel, bad.position, "thread");
  try {
    const a = app(w);
    const fx = noThrow("the start", () => a.launch());
    assert.equal(has(fx, "loaded"), true, "loaded follows");
    assert.equal(a.link.loaded, true);
    assert.equal(
      views(fx).some((v) => v.position === fine.position),
      true,
      "the other channel is read",
    );
    assert.deepEqual(
      unreadableOf(fx),
      [[toHex(w.s.channel)]],
      "told once, with the broken channel",
    );
    assert.equal(comingIn(fx, w.s.channel), false, "nothing of it is left coming");
  } finally {
    undo();
  }
});

// One step of the start alone throws: each loop of the start set, each step of the start's next asks, and the two asks after `loaded`.
const steps: [string, string, RegExp, (w: World) => number][] = [
  ["the owing loop", "thread", /Gate\.owing/, (w) => w.say().position],
  ["the floors loop", "thread", /#isField/, (w) => w.say().position],
  ["the states of the second ask", "type", /fallbacks/, (w) => w.say().position],
  [
    "the working threads of the third ask",
    "type", // the threads were found earlier in the start and kept, so no header's `thread` is read here
    /#workingRoots/,
    (w) => {
      const root = w.prompt();
      w.state(
        writeItem("channel", {
          folder: "/work/a",
          state: "usable",
          defaults: { model: "m", effort: "high", mode: "normal" },
          working: [{ sender: toHex(root.ref.device), name: toHex(root.ref.name) }],
        }),
      );
      return root.position;
    },
  ],
  ["the states read after loaded", "thread", /#askStates/, (w) => w.prompt().position],
  ["the open threads read after loaded", "thread", /#askOpen/, (w) => w.prompt().position],
];
for (const [step, field, during, put] of steps)
  test(`unreadable channel 1: a throw in ${step} alone leaves loaded, the other channel and the effect`, () => {
    const { w, ask } = twoChannels();
    const target = put(w);
    const fine = ask();
    const undo = hostile(w.s.channel, target, field, { during });
    try {
      const a = app(w);
      const fx = noThrow("the start", () => a.launch());
      assert.equal(has(fx, "loaded"), true, "loaded follows");
      assert.equal(
        views(fx).some((v) => v.position === fine.position),
        true,
        "the other channel is read",
      );
      assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]], "told once");
    } finally {
      undo();
    }
  });

test("unreadable channel 2: after a relay restart with a held position in the broken channel, loaded follows and a later tick does not throw", () => {
  const { w, ask } = twoChannels();
  const open = w.prompt();
  w.say();
  const a = app(w);
  assert.equal(has(a.launch(), "loaded"), true);
  a.drop(1);
  const bad = w.bot("text"); // the hostile message comes while the app is away
  const fine = ask();
  const undo = hostile(w.s.channel, bad.position, "thread");
  try {
    w.s.wire.incarnation = fill(8, 16);
    const fx = noThrow("the restart", () => a.connect(60_000, 0, a.stubs));
    assert.equal(
      asked(fx).includes(open.position),
      false,
      "the held position of the broken channel is not asked",
    );
    const done = noThrow("the answers", () => a.serve(fx, 60_000));
    assert.equal(has(done, "loaded"), true);
    const later = noThrow("a tick", () => a.link.tick(70_000));
    assert.equal(a.link.loaded, true);
    assert.deepEqual(unreadableOf([...done, ...later]), [[toHex(w.s.channel)]]);
    assert.equal(
      views(done).some((v) => v.position === fine.position),
      true,
      "the other channel is read again",
    );
  } finally {
    undo();
  }
});

test("unreadable channel 3: after loaded, a live message of the broken channel does not throw, the channel is told, the connection stays", () => {
  const { w, a } = afterLoaded();
  const live = w.bot("text");
  const undo = hostile(w.s.channel, live.position, "thread");
  try {
    const fx = noThrow("the live message", () =>
      a.give([w.s.wire.served(), ...w.s.wire.read(live.position)], 1),
    );
    assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]]);
    assert.equal(has(fx, "close"), false, "the link keeps its connection");
    noThrow("a tick", () => a.link.tick(10_000));
    assert.equal(
      views(fx).some((v) => v.position === live.position),
      false,
      "nothing new of the channel is shown",
    );
  } finally {
    undo();
  }
});

// Each owner call in a world of its own: the first throw puts the channel in the set, and a call after it answers neutral without any analysis.
type Afterwards = ReturnType<typeof afterLoaded>;
const owner: [
  string,
  string,
  "header" | "stub",
  (s: Afterwards) => { ok: boolean; fx?: AppEffect[] },
][] = [
  [
    "page of a thread",
    "sender",
    "header",
    (s) => ({ ok: s.a.link.page(s.w.s.channel, 1, s.open.ref) === "bad-input" }),
  ],
  [
    "page of the open view",
    "thread",
    "header",
    (s) => {
      const page = s.a.link.page(s.w.s.channel, 1, undefined, true);
      return { ok: page === "bad-input" };
    },
  ],
  ["drop", "thread", "header", (s) => ({ ok: s.a.link.drop(s.w.s.channel).length === 0 })],
  [
    "floor",
    "thread",
    "header",
    (s) => ({ ok: s.a.link.floor(s.w.s.channel, undefined, true) === 0 }),
  ],
  [
    "searchCandidates",
    "type",
    "header",
    (s) => {
      const found = s.a.link.searchCandidates({}, {}, 1);
      return {
        ok:
          Array.isArray(found) &&
          found.length > 0 &&
          found.every((c) => toHex(c.channel) !== toHex(s.w.s.channel)),
      };
    },
  ],
  [
    "searchOpen",
    "position",
    "stub",
    (s) => {
      const open = s.a.link.searchOpen(1, [s.fine.position], 1);
      return { ok: typeof open === "object", fx: typeof open === "object" ? open.effects : [] };
    },
  ],
];
for (const [name, field, on, call] of owner)
  test(`unreadable channel 4: ${name} on a channel that throws answers neutral, the others answer, and the channel is told`, () => {
    const s = afterLoaded(field, on);
    try {
      const done = noThrow(name, () => call(s));
      assert.equal(done.ok, true, "the neutral answer, the others answering");
      const told = unreadableOf([...(done.fx ?? []), ...noThrow("a tick", () => s.a.link.tick(5))]);
      assert.deepEqual(told, [[toHex(s.w.s.channel)]]);
    } finally {
      s.undo();
    }
  });

test("unreadable channel 4: once the channel is in the set, the owner's calls on it answer neutral and the others still answer", () => {
  const s = afterLoaded();
  try {
    const { a, w, other } = s;
    assert.equal(a.link.floor(w.s.channel, undefined, true), 0); // the first throw
    assert.equal(a.link.page(w.s.channel, 1), "bad-input");
    assert.deepEqual(a.link.drop(w.s.channel), [], "a drop of the set gives back nothing");
    assert.equal(a.link.floor(w.s.channel, undefined, true), 0);
    assert.equal(a.link.floor(w.s.channel), 0, "no floor to hold a drop back");
    assert.ok(a.link.floor(other) > 0, "the other channel keeps its own");
    const page = a.link.page(other, 1);
    assert.equal(typeof page, "object", "the other channel pages");
    assert.equal(Array.isArray(a.link.drop(other)), true);
    assert.equal(typeof a.link.floor(other, undefined, true), "number");
  } finally {
    s.undo();
  }
});

test("unreadable channel 5: a second start where the throw is gone tells an empty list", () => {
  const { w } = twoChannels();
  const open = w.prompt();
  const bad = w.bot("text");
  const undo = hostile(w.s.channel, bad.position, "thread");
  const a = app(w);
  let first: AppEffect[] = [];
  try {
    first = a.launch();
  } finally {
    undo();
  }
  assert.deepEqual(unreadableOf(first), [[toHex(w.s.channel)]]);
  a.drop(1);
  w.s.wire.incarnation = fill(8, 16);
  const again = a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.equal(has(again, "loaded"), true);
  assert.deepEqual(unreadableOf(again), [[]], "the list is told empty once, replacing the last");
  assert.equal(
    views(again).some((v) => v.position === open.position),
    true,
    "the channel is read again",
  );
  assert.deepEqual(unreadableOf(a.link.tick(70_000)), [], "told again only when it differs");
});

test("unreadable channel 6: a send, a stop and an approval answer in the broken channel are accepted and submitted", () => {
  const { w, a, open, undo } = afterLoaded();
  try {
    a.link.floor(w.s.channel, undefined, true); // the channel is in the set
    const drafts = [
      { ...head("text"), content: JSON.stringify({ markdown: "hi" }) },
      { ...head("prompt"), to: w.s.bot.id, content: JSON.stringify({ text: "/stop" }) },
      {
        ...head("decision"),
        to: w.s.bot.id,
        re: { device: w.s.bot.id, name: open.ref.name }, // a request of the bot's, as a decision names
        thread: open.ref,
        content: JSON.stringify({ answer: "allow" }),
      },
    ];
    let now = 10;
    for (const draft of drafts) {
      const sent = a.link.send(w.s.channel, draft, now);
      assert.equal(typeof sent, "object", `${rowOf(draft)} is accepted, not ${sent}`);
      const fx = a.settle((sent as { effects: AppEffect[] }).effects, now);
      const submits = sentFrames(fx).filter((f) => f.type === "submit");
      assert.equal(submits.length > 0, true, `${rowOf(draft)} is submitted`);
      a.give(
        submits.map((f): Frame => ({ type: "result", request: f.request, code: 0 })),
        now,
      );
      now += 1;
    }
  } finally {
    undo();
  }
});

test("unreadable channel 8: after a live message makes the channel unreadable, it is not left coming and a drop gives nothing back", () => {
  const t = twoChannels();
  const { w } = t;
  const open = w.prompt();
  w.bot("not-run", { re: open.ref, thread: open.ref });
  w.say();
  const a = app(w);
  const all = [...a.launch()];
  assert.equal(has(all, "loaded"), true);
  const live = w.bot("text");
  const undo = hostile(w.s.channel, live.position, "thread");
  try {
    all.push(...a.give([w.s.wire.served(), ...w.s.wire.read(live.position)], 1));
    all.push(...a.link.tick(10_000), ...a.link.tick(20_000));
    assert.deepEqual(unreadableOf(all), [[toHex(w.s.channel)]]);
    assert.equal(
      comingIn(all, w.s.channel),
      false,
      "isComing would hide every count of the board and the menu bar",
    );
    assert.deepEqual(
      a.link.drop(w.s.channel, undefined, [open.ref]),
      [],
      "a drop of the set gives back nothing",
    );
    // A later prompt and its answer in the broken channel are not shown, and nothing throws.
    const prompt = w.prompt();
    const answer = w.bot("not-run", { re: prompt.ref, thread: prompt.ref });
    const later = noThrow("a later prompt", () => [
      ...a.give([w.s.wire.served(), ...w.s.wire.read(prompt.position)], 2),
      ...a.link.tick(30_000),
    ]);
    const shown = views(later).map((v) => v.position);
    assert.equal(shown.includes(prompt.position) || shown.includes(answer.position), false);
  } finally {
    undo();
  }
});

test("unreadable channel 8: the same live messages with no hostile header are shown (control)", () => {
  const { w } = twoChannels();
  const open = w.prompt();
  w.bot("not-run", { re: open.ref, thread: open.ref });
  const a = app(w);
  assert.equal(has(a.launch(), "loaded"), true);
  const other = w.bot("text");
  a.give([w.s.wire.served(), ...w.s.wire.read(other.position)], 1);
  const prompt = w.prompt();
  const answer = w.bot("not-run", { re: prompt.ref, thread: prompt.ref });
  const fx = [
    ...a.give([w.s.wire.served(), ...w.s.wire.read(prompt.position)], 2),
    ...a.link.tick(30_000),
  ];
  assert.equal(
    views(fx).some((v) => v.position === answer.position),
    true,
  );
  assert.deepEqual(unreadableOf(fx), []);
});

test("unreadable channel 8: a held position of the broken channel is not asked after a restart, and the channel is not left coming", () => {
  const { w } = twoChannels();
  const open = w.prompt();
  w.say();
  const a = app(w);
  a.launch();
  a.drop(1);
  const bad = w.bot("text");
  const undo = hostile(w.s.channel, bad.position, "thread");
  try {
    w.s.wire.incarnation = fill(8, 16);
    const fx = a.connect(60_000, 0, a.stubs);
    assert.equal(asked(fx).includes(open.position), false);
    const done = [...a.serve(fx, 60_000), ...a.link.tick(70_000)];
    assert.equal(comingIn(done, w.s.channel), false);
  } finally {
    undo();
  }
});

test("unreadable channel 8: the pending items of the broken channel are not submitted again at the next rest", () => {
  const { w, a, open, undo } = afterLoaded();
  try {
    a.link.floor(w.s.channel, undefined, true); // the channel is in the set
    const sent = a.link.send(
      w.s.channel,
      { ...head("text"), content: JSON.stringify({ markdown: "hi" }) },
      10,
    );
    assert.equal(typeof sent, "object");
    const fx = a.settle((sent as { effects: AppEffect[] }).effects, 10);
    const submits = sentFrames(fx).filter((f) => f.type === "submit");
    assert.equal(submits.length, 1, "submitted once");
    const accepted = a.give(
      submits.map((f): Frame => ({ type: "result", request: f.request, code: 0 })),
      11,
    );
    a.drop(12);
    const back = noThrow("the next connection", () => a.connect(60_000, 0));
    assert.equal(
      sentFrames(back).filter((f) => f.type === "submit").length,
      0,
      "not sent again at the rest",
    );
    assert.deepEqual(
      back.filter((e) => e.do === "outbox"),
      [],
      "nothing is back to waiting",
    );
    const shown = [...fx, ...accepted, ...back].flatMap((e) =>
      e.do === "outbox" ? [e.items.map((i) => i.state)] : [],
    );
    assert.deepEqual(
      shown.at(-1),
      ["sent"],
      "the owner's list keeps it as sent, which the relay accepted",
    );
    assert.equal(open.position > 0, true);
  } finally {
    undo();
  }
});

test("unreadable channel 8: what waited in the channel, and what the relay refused of it, is forgotten when it joins the set", () => {
  const { w } = twoChannels();
  const old = finished(w); // a thread the start does not hold
  const a = app(w);
  assert.equal(has(a.launch(), "loaded"), true);
  const all: AppEffect[] = [];
  const reply = w.say({ thread: old.ref }); // waits for the thread it lacks, which the relay refuses
  const arrived = a.give([w.s.wire.served(), ...w.s.wire.read(reply.position)], 1);
  all.push(...arrived, ...answers(a, w, arrived, 1, 2));
  assert.equal(
    comingIn(all, w.s.channel),
    true,
    "the channel is coming: a message waits and a get was refused",
  );
  const bad = w.bot("text");
  const undo = hostile(w.s.channel, bad.position, "thread");
  try {
    const fx = noThrow("the hostile message", () =>
      a.give([w.s.wire.served(), ...w.s.wire.read(bad.position)], 3),
    );
    assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]]);
    assert.equal(comingIn([...all, ...fx], w.s.channel), false, "nothing of it waits any more");
  } finally {
    undo();
  }
});

test("unreadable channel 9: what a pass judged of a channel before it gave up on it is neither released nor asked", () => {
  const { w, say } = twoChannels();
  const one = finished(w);
  const two = finished(w);
  const a = app(w);
  assert.equal(has(a.launch(), "loaded"), true);
  const first = w.say({ thread: one.ref }); // judged first: lacks its thread
  const bad = w.bot("text");
  const state = stateField(w, w.s.alice.first, two.ref, "active"); // judged next: `opens` reads `to`
  const undo = hostile(w.s.channel, bad.position, "to");
  try {
    const fx = noThrow("the chunk", () =>
      a.chunk(
        [w.s.wire.served(), ...[first, bad, state].flatMap((m) => w.s.wire.read(m.position))],
        1,
      ),
    );
    assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]]);
    assert.deepEqual(
      asked(fx).filter((p) => [one.position, one.answer.position].includes(p)),
      [],
      "what the thread lacks is not asked",
    );
    assert.equal(
      views(fx).some((v) => v.position === first.position),
      false,
    );
    noThrow("a later message elsewhere", () => a.chunk([...w.s.wire.read(say().position)], 2));
  } finally {
    undo();
  }
});

// A live message's own handling (`#heard`, `#take`, `#open`, `#message`) reads the header of the message the reading checked, never a stub's, so no stub field can make it
// throw; what it parses is the body, which the sender chose. These bodies are the hostile ones of every kind the link reads, before the start and live after it.
const HOSTILE_BODIES = [
  "",
  "{",
  "null",
  "[]",
  '"text"',
  '{"working": 5}',
  '{"working": [{"sender": 1, "name": []}], "defaults": null, "folder": {}}',
  `{"a":${"[".repeat(50_000)}${"]".repeat(50_000)}}`,
  "\u0000\ud800",
];

test("unreadable channel 10: a hostile body of any kind the link reads throws nothing, before the start and live, and puts no channel in the set", () => {
  const w = world();
  const root = w.prompt();
  const answer = w.bot("not-run", { re: root.ref, thread: root.ref });
  const bodies = (): { position: number }[] =>
    HOSTILE_BODIES.flatMap((body) => [
      { position: w.state(body) },
      ...(["profile", "person", "device", "sidebar", "usage"] as const).map((row) => ({
        position: w.inSpace(row, body),
      })),
      stateField(w, w.s.bot, root.ref, { raw: body }),
      stateField(w, w.s.alice.first, root.ref, { raw: body }),
    ]);
  bodies(); // on the wire before the start
  const a = app(w);
  const all = noThrow("the start", () => a.launch());
  assert.equal(has(all, "loaded"), true);
  const live = bodies();
  for (const m of live)
    all.push(
      ...noThrow(`a live body at ${m.position}`, () =>
        a.give([w.s.wire.served(), ...w.s.wire.read(m.position)], 1),
      ),
    );
  all.push(...noThrow("a tick", () => a.link.tick(10_000)));
  assert.deepEqual(unreadableOf(all), [], "none of them makes a channel unreadable");
  assert.equal(
    views(all).some((v) => v.position === answer.position),
    true,
    "the channel is read as before",
  );
});

/** The first stub of a gate pass: a message `hostile` of the broken channel judged free, a state field whose `opens` reads `to`, F5's field, and another channel's text in one chunk. */
function judged(poisoned: boolean) {
  const { w, say } = twoChannels();
  const root = finished(w); // a prompt, its answer and the owner's `Done`: neither the start set nor the open threads ask it
  const a = app(w);
  assert.equal(has(a.launch(), "loaded"), true);
  const bad = w.bot("text"); // a plain message of the bot: its thread is itself, free once held
  stateField(w, w.s.alice.first, root.ref, "active"); // a state of a thread the screens do not hold: the gate asks `opens`, which reads a message's `thread`
  const elsewhere = say();
  const undo = poisoned
    ? hostile(w.s.channel, bad.position, "thread", { during: /#opens/ })
    : () => {};
  return { w, a, say, bad, elsewhere, undo };
}

test("unreadable channel 9: a pass in which opens throws after another message of the channel was judged free leaves the link standing (control without the throw)", () => {
  const { w, a, bad, elsewhere, undo } = judged(false);
  try {
    const fx = noThrow("the chunk", () =>
      a.chunk(
        [w.s.wire.served(), ...w.s.wire.read(elsewhere.position), ...w.s.wire.read(bad.position)],
        1,
      ),
    );
    assert.deepEqual(unreadableOf(fx), []);
  } finally {
    undo();
  }
});

test("unreadable channel 9: a pass in which opens throws after another message of the channel was judged free leaves the link standing", () => {
  const { w, a, say, bad, elsewhere, undo } = judged(true);
  const seen: AppEffect[] = [];
  try {
    seen.push(
      ...noThrow("the chunk", () =>
        a.chunk(
          [w.s.wire.served(), ...w.s.wire.read(elsewhere.position), ...w.s.wire.read(bad.position)],
          1,
        ),
      ),
    );
    const later = say();
    seen.push(...noThrow("a tick", () => a.link.tick(80_000)));
    seen.push(
      ...noThrow("a later chunk", () => a.chunk([...w.s.wire.read(later.position)], 90_000)),
    );
    seen.push(...noThrow("closed", () => a.link.closed(1, 95_000)));
  } finally {
    undo();
  }
  assert.deepEqual(unreadableOf(seen), [[toHex(w.s.channel)]]);
  assert.equal(
    views(seen).some((v) => v.position === elsewhere.position),
    true,
    "the other channel's message is shown",
  );
});

/**
 * A live message covered by a deletion read before it enters the channel's headers comes out of `Reading` as no `message`, so
 * `Gate.arrived` never joins it; a message of the channel already waits for its root. The next `#judge` is the first to join the new
 * header, and the guard around `#in(channel).of` there is the one that catches the throw.
 */
test("unreadable channel 11: a covered live message joins the headers with no arrived, and the judge's guard catches the throw", () => {
  const t = twoChannels();
  const { w } = t;
  const root = w.say();
  for (let i = 0; i < 5; i++) w.say();
  t.ask();
  const a = app(w);
  assert.equal(has(a.launch(), "loaded"), true);
  // A live reply of the bot in the root's thread: it waits for its root, whose get is left in flight.
  let from = w.s.wire.items.length;
  const reply = w.bot("not-run", { re: root.ref, thread: root.ref });
  const first = noThrow("the reply", () => a.give(w.s.wire.push(from), 1));
  assert.ok(asked(first).includes(root.position), "the root is asked");
  assert.equal(
    views(first).some((v) => v.position === reply.position),
    false,
    "the reply waits",
  );
  // The bot deletes a name, then sends a message of that name: covered, kept as a stub, never a message out.
  const name = new Uint8Array(16).fill(61);
  from = w.s.wire.items.length;
  deletes(w, [{ device: w.s.bot.id, name }]);
  const bad = w.bot("text", { name });
  const undo = hostile(w.s.channel, bad.position, "thread");
  try {
    const fx = noThrow("the covered message", () => a.give(w.s.wire.push(from), 2));
    assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]], "the channel is told");
    noThrow("a tick", () => a.link.tick(10_000));
    assert.equal(a.link.loaded, true);
  } finally {
    undo();
  }
});

/**
 * Counts what the link keeps by position for a channel. The map is private and no call shows it, so the Maps the link's own field initializers make (the gate's, which keeps what the screens hold, is not one of them) are
 * recorded for as long as this runs: `held` counts the entries of them that name `channel`.
 */
function trackHeld() {
  const Real = globalThis.Map;
  const made: Map<unknown, unknown>[] = [];
  class Tracked<K, V> extends Real<K, V> {
    constructor(entries?: Iterable<readonly [K, V]> | null) {
      super(entries);
      const frames = String(new Error().stack).split("\n");
      if (
        /<instance_members_initializer>/.test(frames[2] ?? "") &&
        /new AppLink\b/.test(frames[3] ?? "")
      )
        made.push(this);
    }
  }
  globalThis.Map = Tracked as unknown as MapConstructor;
  return {
    held: (channel: Bytes) =>
      made.reduce(
        (n, m) =>
          n +
          [...m.values()].filter((v) => {
            const h = (v as { h?: MessageHeader; opened?: boolean } | undefined)?.h;
            return !!h && "opened" in (v as object) && toHex(h.channel) === toHex(channel);
          }).length,
        0,
      ),
    /** The messages of `channel` held for a key: lists of `{ message, position }` (the link's `#waiting`). */
    waiting: (channel: Bytes) =>
      made.reduce(
        (n, m) =>
          n +
          [...m.values()]
            .filter(Array.isArray)
            .flatMap((l) => l as { message?: { header?: MessageHeader } }[])
            .filter((x) => x?.message?.header && toHex(x.message.header.channel) === toHex(channel))
            .length,
        0,
      ),
    /** The file keys held (the link's `#fileKeys`: `{ key, size }` by channel and name). */
    fileKeys: () =>
      made.reduce(
        (n, m) =>
          n +
          [...m.values()].filter((v) => !!v && typeof v === "object" && "key" in v && "size" in v)
            .length,
        0,
      ),
    stop: () => {
      globalThis.Map = Real;
    },
  };
}

test("unreadable channel 12: the messages a channel held are let go when it joins the set, and none of it is held after", () => {
  const t = twoChannels();
  const { w } = t;
  const open = w.prompt();
  w.bot("not-run", { re: open.ref, thread: open.ref });
  t.ask();
  const track = trackHeld();
  let undo = () => {};
  try {
    const a = app(w);
    assert.equal(has(a.launch(), "loaded"), true);
    assert.ok(track.held(w.s.channel) > 0, "control: the channel's start set is held");
    assert.ok(track.held(t.other) > 0, "control: the other channel's is held");
    const live = w.bot("text");
    undo = hostile(w.s.channel, live.position, "thread");
    const all = a.give([w.s.wire.served(), ...w.s.wire.read(live.position)], 1);
    assert.deepEqual(unreadableOf(all), [[toHex(w.s.channel)]]);
    assert.equal(track.held(w.s.channel), 0, "what it held is let go when it joins the set");
    // A later prompt and its answer in the channel are heard and not kept.
    const prompt = w.prompt();
    w.bot("not-run", { re: prompt.ref, thread: prompt.ref });
    noThrow("a later prompt", () =>
      a.give([w.s.wire.served(), ...w.s.wire.read(prompt.position)], 2),
    );
    assert.equal(track.held(w.s.channel), 0, "a later message of the set is not kept");
    assert.ok(track.held(t.other) > 0, "the other channel keeps what it held");
  } finally {
    undo();
    track.stop();
  }
});

test("unreadable channel 12: a message a get answers after its channel joined the set is not kept", () => {
  const t = twoChannels();
  const { w } = t;
  const root = w.say();
  for (let i = 0; i < 5; i++) w.say();
  t.ask();
  const track = trackHeld();
  let undo = () => {};
  try {
    const a = app(w);
    assert.equal(has(a.launch(), "loaded"), true);
    // A live reply waits for its root, whose get is left in flight.
    let from = w.s.wire.items.length;
    w.bot("not-run", { re: root.ref, thread: root.ref });
    const first = a.give(w.s.wire.push(from), 1);
    assert.ok(asked(first).includes(root.position), "the root is asked");
    // The channel joins the set while that get is out.
    const name = new Uint8Array(16).fill(61);
    from = w.s.wire.items.length;
    deletes(w, [{ device: w.s.bot.id, name }]);
    const bad = w.bot("text", { name });
    undo = hostile(w.s.channel, bad.position, "thread");
    const fx = a.give(w.s.wire.push(from), 2);
    assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]]);
    assert.equal(track.held(w.s.channel), 0);
    // The relay answers the root's get now.
    a.serve(first, 3);
    assert.equal(track.held(w.s.channel), 0, "the answered root is not kept");
    assert.ok(track.held(t.other) > 0, "control: the other channel still holds its own");
  } finally {
    undo();
    track.stop();
  }
});

test("unreadable channel 13: a search counts the channels of its scope in the set, once its list is computed", () => {
  const s = afterLoaded("type");
  try {
    const { a, w, other, open } = s;
    const broken = w.s.channel;
    assert.equal(a.link.searchUnreadable({}), 0, "nothing is in the set before the throw");
    const found = a.link.searchCandidates({}, {}, 1); // the throw is inside this call
    assert.equal(Array.isArray(found), true);
    assert.equal(a.link.searchUnreadable({}), 1, "the channel that joined during the call counts");
    assert.equal(a.link.searchUnreadable({ channel: broken }), 1);
    assert.equal(a.link.searchUnreadable({ channel: other }), 0, "a scope of the sound channel");
    assert.equal(
      a.link.searchUnreadable({ channel: broken, root: open.ref }),
      1,
      "a thread as its channel",
    );
    assert.equal(a.link.searchUnreadable({ channel: other, root: open.ref }), 0);
    assert.equal(a.link.searchUnreadable({ channel: fill(9, 32) }), 0, "a channel nobody read");
    const again = a.link.searchCandidates({}, {}, 2);
    assert.equal(Array.isArray(again) && again.length > 0, true, "the others answer");
    assert.equal(a.link.searchUnreadable({}), 1, "a channel in the set counts once");
  } finally {
    s.undo();
  }
});

test("unreadable channel 13: a thread scope in a channel that throws on its root answers no candidates and counts the channel", () => {
  const s = afterLoaded("thread");
  try {
    const { a, w, open } = s;
    const found = a.link.searchCandidates({ channel: w.s.channel, root: open.ref }, {}, 1);
    assert.deepEqual(found, [], "not a refusal: the answer carries the count");
    assert.equal(a.link.searchUnreadable({ channel: w.s.channel, root: open.ref }), 1);
    // The same scope once the channel is in the set.
    assert.deepEqual(a.link.searchCandidates({ channel: w.s.channel, root: open.ref }, {}, 2), []);
  } finally {
    s.undo();
  }
});

test("unreadable channel 13: with no channel in the set the count is 0, and a root the channel holds none of is still refused", () => {
  const { w, other } = twoChannels();
  w.prompt();
  const a = app(w);
  assert.equal(has(a.launch(), "loaded"), true);
  assert.equal(a.link.searchUnreadable({}), 0);
  assert.equal(a.link.searchUnreadable({ channel: other }), 0);
  const none = { device: w.s.bot.id, name: fill(77, 16) };
  assert.equal(a.link.searchCandidates({ channel: other, root: none }, {}, 1), "bad-input");
});

test("unreadable channel 13: the space in the set is not a channel a search skipped", () => {
  const { w, other } = twoChannels();
  w.prompt();
  const home = w.inSpace("text", "{}");
  const undo = hostile(w.home.id, home, "type");
  try {
    const a = app(w);
    const fx = noThrow("the start", () => a.launch());
    assert.equal(has(fx, "loaded"), true);
    assert.deepEqual(unreadableOf(fx), [[toHex(w.home.id)]], "control: the space is in the set");
    assert.equal(a.link.searchUnreadable({}), 0, "a search never opens the space");
    assert.equal(a.link.searchUnreadable({ channel: other }), 0);
  } finally {
    undo();
  }
});

test("unreadable channel 14: messages of a channel in the set under an epoch whose key never opens are not held for it", () => {
  const t = twoChannels();
  const { w } = t;
  const open = w.prompt();
  w.bot("not-run", { re: open.ref, thread: open.ref });
  t.ask();
  const track = trackHeld();
  let undo = () => {};
  try {
    const a = app(w);
    assert.equal(has(a.launch(), "loaded"), true);
    const live = w.bot("text");
    undo = hostile(w.s.channel, live.position, "thread");
    const fx = a.give([w.s.wire.served(), ...w.s.wire.read(live.position)], 1);
    assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]], "control: in the set");
    // The hostile bot rolls an epoch whose seals hold another key: the app never opens it.
    const wrong = platform.random(32);
    const seals = [wrongSeal(w.s, wrong)];
    let from = w.s.wire.items.length;
    const late = w.s.epoch({ seals });
    a.give(w.s.wire.push(from), 2);
    from = w.s.wire.items.length;
    for (let i = 0; i < 50; i++)
      w.put(w.s.bot, w.s.channel, late as Parameters<World["put"]>[2], { ...head("text") });
    noThrow("the flood", () => a.give(w.s.wire.push(from), 3));
    assert.equal(track.waiting(w.s.channel), 0, "a channel in the set keeps none of its messages");
  } finally {
    undo();
    track.stop();
  }
});

test("unreadable channel 14: a message of a channel in the set that waited for a key is let go when the channel joins the set", () => {
  const t = twoChannels();
  const { w } = t;
  const open = w.prompt();
  w.bot("not-run", { re: open.ref, thread: open.ref });
  t.ask();
  const track = trackHeld();
  let undo = () => {};
  try {
    const a = app(w);
    assert.equal(has(a.launch(), "loaded"), true);
    const wrong = platform.random(32);
    const seals = [wrongSeal(w.s, wrong)];
    let from = w.s.wire.items.length;
    const late = w.s.epoch({ seals });
    a.give(w.s.wire.push(from), 1);
    from = w.s.wire.items.length;
    for (let i = 0; i < 5; i++)
      w.put(w.s.bot, w.s.channel, late as Parameters<World["put"]>[2], { ...head("text") });
    noThrow("the messages", () => a.give(w.s.wire.push(from), 2));
    assert.equal(track.waiting(w.s.channel), 5, "control: held for the key");
    const live = w.bot("text");
    undo = hostile(w.s.channel, live.position, "thread");
    const fx = a.give([w.s.wire.served(), ...w.s.wire.read(live.position)], 3);
    assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]], "in the set");
    assert.equal(track.waiting(w.s.channel), 0, "let go when it joined the set");
  } finally {
    undo();
    track.stop();
  }
});

test("unreadable channel 15: file keys named by messages of a channel in the set are not kept", () => {
  const t = twoChannels();
  const { w } = t;
  const open = w.prompt();
  w.bot("not-run", { re: open.ref, thread: open.ref });
  t.ask();
  const track = trackHeld();
  let undo = () => {};
  try {
    const a = app(w);
    assert.equal(has(a.launch(), "loaded"), true);
    const live = w.bot("text");
    undo = hostile(w.s.channel, live.position, "thread");
    const fx = a.give([w.s.wire.served(), ...w.s.wire.read(live.position)], 1);
    assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]], "control: in the set");
    const before = track.fileKeys();
    const from = w.s.wire.items.length;
    for (let i = 0; i < 20; i++) w.say({}, [fill(100 + i, 32), fill(200 + i, 32)]);
    noThrow("the flood", () => a.give(w.s.wire.push(from), 2));
    assert.equal(track.fileKeys() - before, 0, "a channel in the set keeps no new file key");
  } finally {
    undo();
    track.stop();
  }
});

for (const order of ["field first", "reply first"] as const)
  test(`unreadable channel 16 (${order}): a channel that enters the set in the gate's judge, with other waiting threads of it, throws nothing`, () => {
    const t = twoChannels();
    const { w } = t;
    const r1 = w.say();
    const r2 = w.say();
    const r3 = w.say();
    for (let i = 0; i < 5; i++) w.say();
    t.ask();
    const a = app(w);
    assert.equal(has(a.launch(), "loaded"), true);
    const from = w.s.wire.items.length;
    if (order === "reply first") w.bot("not-run", { re: r2.ref, thread: r2.ref });
    stateField(w, w.s.alice.first, r1.ref, "active"); // a state field of thread r1: the gate asks `opens` of it
    w.bot("not-run", { re: r3.ref, thread: r3.ref });
    w.bot("not-run", { re: r2.ref, thread: r2.ref });
    const undo = hostile(w.s.channel, r1.position, "thread", { during: /#opens/ });
    try {
      const fx = noThrow("the live call", () => a.chunk(w.s.wire.push(from), 1));
      assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]]);
    } finally {
      undo();
    }
  });

let renames = 9000;
/** A channel-name message (`channel-name`) from the owner's app device into the world's channel, under the held epoch key. */
function rename(w: World, text: string, key: Bytes = w.epoch.key, n = ++renames) {
  return w.s.wire.put(
    4,
    sentBy(
      w.s.alice.first,
      sealMessage(
        platform,
        key,
        {
          channel: w.s.channel,
          counter: ++renames,
          epoch: w.epoch.id,
          sender: w.s.alice.first.id,
          run: fill(9, 16),
          incarnation: w.s.wire.incarnation,
          time: 1_700_000_000_000,
          ...head("channel-name"),
          name: named(n),
        },
        { files: [], content: encodeName("channel-name", text) },
      ),
    ),
  );
}

for (const inSet of [false, true])
  test(`unreadable channel 17: a rename of the channel, its key held, is told to the screens (channel ${inSet ? "in" : "not in"} the set)`, () => {
    const t = twoChannels();
    const { w } = t;
    const open = w.prompt();
    w.bot("not-run", { re: open.ref, thread: open.ref });
    t.ask();
    let undo = () => {};
    try {
      const a = app(w);
      assert.equal(has(a.launch(), "loaded"), true);
      const live = w.bot("text");
      if (inSet) undo = hostile(w.s.channel, live.position, "thread");
      const fx = a.give([w.s.wire.served(), ...w.s.wire.read(live.position)], 1);
      assert.deepEqual(unreadableOf(fx), inSet ? [[toHex(w.s.channel)]] : []);
      const from = w.s.wire.items.length;
      rename(w, "renamed");
      const told = [
        ...noThrow("the rename", () => a.give(w.s.wire.push(from), 2)),
        ...noThrow("a tick", () => a.link.tick(10_000)),
      ];
      const names = told.flatMap((e) =>
        e.do === "names"
          ? e.names.filter((x) => x.row === "channel-name").map((x) => [toHex(x.target), x.name])
          : [],
      );
      assert.deepEqual(
        names,
        [[toHex(w.s.channel), "renamed"]],
        "the new name reaches the screens",
      );
    } finally {
      undo();
    }
  });

for (const order of ["bad copy first", "good copy first"] as const)
  for (const inSet of [false, true])
    test(`unreadable channel 18: two copies of one rename, one not opening under the held key (${order}), channel ${inSet ? "in" : "not in"} the set`, () => {
      const t = twoChannels();
      const { w } = t;
      const open = w.prompt();
      w.bot("not-run", { re: open.ref, thread: open.ref });
      t.ask();
      let undo = () => {};
      try {
        const a = app(w);
        assert.equal(has(a.launch(), "loaded"), true);
        const live = w.bot("text");
        if (inSet) undo = hostile(w.s.channel, live.position, "thread");
        const fx = a.give([w.s.wire.served(), ...w.s.wire.read(live.position)], 1);
        assert.deepEqual(unreadableOf(fx), inSet ? [[toHex(w.s.channel)]] : []);
        const keys =
          order === "bad copy first" ? [fill(3, 32), w.epoch.key] : [w.epoch.key, fill(3, 32)];
        const told: AppEffect[] = [];
        let i = 2;
        for (const key of keys) {
          const from = w.s.wire.items.length;
          rename(w, "renamed", key, 8888);
          told.push(...noThrow("a copy", () => a.give(w.s.wire.push(from), i++)));
        }
        told.push(...noThrow("a tick", () => a.link.tick(10_000)));
        const names = told.flatMap((e) =>
          e.do === "names"
            ? e.names.filter((x) => x.row === "channel-name").map((x) => [toHex(x.target), x.name])
            : [],
        );
        assert.equal(names.at(-1)?.[1], "renamed", `names told: ${JSON.stringify(names)}`);
      } finally {
        undo();
      }
    });

// What the app link keeps in order, and over a rewind (issue 703): each test holds one line that moving the code could reorder or drop.

test("ORDER floors: the floor a page moved is told until the start set of a new incarnation is chosen", () => {
  const w = world();
  for (let i = 0; i < 130; i++) w.say();
  const a = app(w);
  a.launch();
  const asked1 = a.link.page(w.s.channel, 1);
  assert.ok(typeof asked1 === "object");
  a.serve(a.settle(asked1.effects, 1), 1);
  const floor = a.link.floor(w.s.channel);
  a.drop(2);
  w.s.wire.incarnation = fill(8, 16);
  a.connect(60_000, 0, () => []);
  assert.equal(a.link.floor(w.s.channel), floor);
});

test("ORDER states: a state of the old incarnation names no thread working in the new one", () => {
  const w = world();
  const done = finished(w);
  for (let i = 0; i < 5; i++) w.say();
  w.state(working()); // an older state of the bot, which names none
  const state = w.state(working(done.ref));
  const a = app(w);
  a.launch();
  const from = w.s.wire.items.length;
  deletes(w, [{ device: w.s.bot.id, name: decodedName(w, state) }]);
  a.give(w.s.wire.push(from), 10);
  a.drop(11);
  w.s.wire.incarnation = fill(8, 16);
  a.serve(a.connect(60_000, 0, erasing(w, state)), 60_000);
  assert.equal(a.link.loaded, true);
  const gone = a.link.drop(w.s.channel).map((r) => toHex(r.name));
  assert.equal(gone.includes(toHex(done.ref.name)), true);
});
test("ORDER fetchrest: a start whose last get the link refuses runs the rest duties in the call of loaded", () => {
  const w = world();
  w.prompt();
  finished(w);
  const listed = Reading.prototype.listed;
  // Each reading refuses its first list, so the start ends inside `#fetch`; counted by reading, since two links may run side by side.
  const refused = new WeakSet<Reading>();
  Reading.prototype.listed = function (this: Reading, positions: readonly number[]) {
    if (refused.has(this)) return listed.call(this, positions);
    refused.add(this);
    return false;
  };
  try {
    const a = app(w);
    a.start();
    assert.equal(a.link.loaded, true);
    const call = a.lists.find((l) => has(l, "loaded")) as AppEffect[];
    assert.equal(has(call, "devices"), true);
  } finally {
    Reading.prototype.listed = listed;
  }
});

test("ORDER unreadable: the channels that could not be read stay listed until the start set of a new incarnation is chosen", () => {
  const { w } = twoChannels();
  w.prompt();
  const bad = w.bot("text");
  const undo = hostile(w.s.channel, bad.position, "thread");
  const a = app(w);
  let first: AppEffect[] = [];
  try {
    first = a.launch();
  } finally {
    undo();
  }
  assert.deepEqual(unreadableOf(first), [[toHex(w.s.channel)]], "control");
  a.drop(1);
  w.s.wire.incarnation = fill(8, 16);
  const again = a.connect(60_000, 0, () => []); // no message of the pass: it does not reach its rest
  assert.equal(a.link.loaded, false, "control: the new incarnation is taken");
  assert.deepEqual(unreadableOf(again), []);
});
