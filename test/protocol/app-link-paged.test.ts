/**
 * The app's paged history (design 4.3 points 3 to 5, 5.1 to 5.5): the start set, `loaded`, the read-back, the pages of a channel and of a
 * thread, the drop and a relay restart, on real bytes and the frames of `reading-world.ts`. A test named after one of the model's ends
 * with ` [model L...]`; the model is `actions/scripts/2026-11-13-app-protocol-model` (README, "The light device and its pages").
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { toHex } from "../../src/protocol/bytes.ts";
import type { CopyItem, CopyPort } from "../../src/protocol/copy-port.ts";
import { idKey } from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { type FieldSlot, fieldDraft, fieldSlot } from "../../src/protocol/fields.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { signedId } from "../../src/protocol/ids.ts";
import type { AppEffect, AppPersist, SearchScope } from "../../src/protocol/index.ts";
import { head, rowOf, writeItem } from "../../src/protocol/items.ts";
import {
  decodeMessage,
  type MessageHeader,
  messageChecker,
  type Reference,
  sealMessage,
} from "../../src/protocol/messages.ts";
import type { ThreadRecord } from "../../src/protocol/thread-records.ts";
import type { WorkState } from "../../src/protocol/words.ts";

/** How many replies a thread of these tests holds: more than one screen of it. */
const MANY = 10;

import type { Bytes } from "../../src/protocol/platform.ts";
import { encodeName, encodeProfile } from "../../src/protocol/profile.ts";
import { newKept, Reading, type Stub } from "../../src/protocol/reading.ts";
import { platform } from "../relay/support.ts";
import { fill, type Keyed, keyed, sentBy } from "../relay/world.ts";
import {
  answer,
  answers,
  app,
  asked,
  askedLists,
  at,
  closed,
  deletes,
  erasing,
  finished,
  gets,
  has,
  keyIn,
  named,
  pageOn,
  pages,
  reads,
  type Sent,
  sentFrames,
  sorted,
  stateField,
  storedOf,
  toldAt,
  views,
  type World,
  working,
  world,
} from "./app-link-world.ts";
import { addChannel, lateEpoch, lateGap, play, receivingOf, wrongSeal } from "./reading-world.ts";

/** The name of the message at `at` on the wire. */
const decodedName = (w: World, at: number): Bytes => {
  const item = w.s.wire.items[at];
  assert.ok(item?.kind === 4);
  const m = decodeMessage(item.signed);
  assert.ok(m.ok);
  return m.value.header.name;
};

/** `refs` without the state fields `closed` wrote, whose names count from 4001. */
const messages = (refs: Reference[]) =>
  refs.filter((r) => (r.name[0] as number) * 256 + (r.name[1] as number) < 4000);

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

test("an open thread of more than 256 messages goes in gets of at most 256 and loaded waits for the last [model L5]", () => {
  const w = world();
  const root = w.prompt();
  for (let i = 0; i < 299; i++) w.say({ thread: root.ref });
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
  assert.equal(views(second).length, 0, "the thread's messages wait for its last answer");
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

test("two messages of one bot with one name do not stop the start set: its name roots no thread of a bot, and a page brings what names it [advisory vvg6 F5]", () => {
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
  assert.equal(has(a.serve(fx), "loaded"), true);
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  assert.ok(asked(a.serve(page.effects, 1)).includes(request.position));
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
  assert.deepEqual(asked(rested), [root.position, reply.position], "the rest asks the thread");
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

test("a relay restart goes on: nothing is asked again, what was written meanwhile is told once, and nothing is sent before the new head [model copy rule 2]", () => {
  const w = world();
  const open = w.prompt();
  w.say();
  const a = app(w);
  assert.equal(has(a.launch(), "loaded"), true);
  const from = w.s.wire.items.length;
  a.drop(1);
  w.s.wire.incarnation = fill(8, 16);
  const added = w.say({ thread: open.ref });
  const queued = a.link.send(
    w.s.channel,
    { ...head("text"), content: JSON.stringify({ text: "hi" }) },
    2,
  );
  assert.ok(typeof queued === "object");
  a.settle(queued.effects, 2);
  const before = a.connect(60_000, from, (frames) => frames.slice(0, -1));
  const inc = before.find((e) => e.do === "deliver" && e.out.do === "incarnation");
  assert.ok(inc?.do === "deliver" && inc.out.do === "incarnation");
  assert.deepEqual([inc.out.changed, inc.out.restarted], [false, true]);
  assert.deepEqual(
    sentFrames(before).map((f) => f.type),
    ["prove-active", "read"],
    "no get and no submit before the head",
  );
  const done = a.serve(a.give([w.s.wire.head()], 60_000), 60_000);
  assert.deepEqual(
    [...views(before), ...views(done)].map((v) => v.position),
    [added.position],
  );
  assert.equal(
    sentFrames(done).some((f) => f.type === "submit"),
    true,
  );
  assert.equal(a.link.loaded, true);
  assert.equal(has(done, "loaded"), false, "what is loaded is not loaded again");
});

test("a relay restart asks again what the relay refused, which a reconnection does not [model copy rule 2]", () => {
  const w = world();
  w.prompt(); // never answered: the start set asks its thread
  const a = app(w);
  const first = a.start();
  const refused = asked(first);
  assert.ok(refused.length > 0);
  // Every get is refused, the later steps' too, until none is in flight.
  for (let todo = gets(first); todo.length; )
    todo = todo.flatMap((g) => gets(a.give([{ type: "result", request: g.request, code: 1 }], 0)));
  /** What a new connection asks, and what its answers bring. */
  const again = (now: number) => {
    a.drop(now);
    const fx = a.connect(now + 60_000, w.s.wire.items.length);
    return [asked(fx), views(a.serve(fx, now + 60_000)).map((v) => v.position)];
  };
  assert.deepEqual(again(1), [[], []]);
  w.s.wire.incarnation = fill(8, 16);
  assert.deepEqual(again(100_000), [refused, refused]);
  // Answered since: another start of the relay asks it no more.
  w.s.wire.incarnation = fill(9, 16);
  assert.deepEqual(again(200_000), [[], []]);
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

test("a page is the newest threads that are not given until their messages reach 100, in one get, then the page effect with the floor moved [model L12, local copy design 7]", () => {
  const { w, a, texts, loaded, ask } = paged(250);
  assert.equal(views(loaded).length, 0, "the start holds none of the texts");
  const channel = w.s.channel;
  assert.equal(a.link.floor(channel), w.s.wire.items.length, "nothing is given: it is the head");
  const first = ask(1);
  assert.deepEqual(askedLists(first.fx), [nth(texts, 150, 250)]);
  assert.equal(a.link.page(channel, 2), "busy", "one page of a channel at a time");
  const done = a.serve(first.fx, 1);
  assert.deepEqual(sorted(toldAt(done)), nth(texts, 150, 250));
  assert.ok(
    at(done, "page") > done.findLastIndex((e) => e.do === "deliver"),
    "the page effect follows its messages",
  );
  assert.deepEqual(pages(done), [{ page: first.page, done: false, root: undefined }]);
  assert.equal(
    a.link.floor(channel),
    texts[150]?.position,
    "the floor moved down to the page's end",
  );
  const second = a.serve(ask(2).fx, 2);
  assert.deepEqual(sorted(toldAt(second)), nth(texts, 50, 150));
  assert.equal(pages(second)[0]?.done, false);
  const third = a.serve(ask(3).fx, 3);
  assert.deepEqual(sorted(toldAt(third)), nth(texts, 0, 50));
  assert.equal(pages(third)[0]?.done, true, "nothing older is left");
  assert.equal(a.link.floor(channel), 0);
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

test("the last thread of a page comes whole: its answer is never a channel line without its prompt [model L12]", () => {
  const w = world();
  w.say();
  const p = finished(w);
  const last = Array.from({ length: 99 }, () => w.say());
  const a = app(w);
  a.launch();
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  const done = a.serve(a.settle(r.effects, 1), 1);
  assert.deepEqual(sorted(toldAt(done)), [
    p.position,
    p.answer.position,
    p.state.position,
    ...last.map((x) => x.position),
  ]);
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
  const texts = Array.from({ length: 100 }, () => w.say());
  const reply = w.say({ thread: root.ref });
  const a = app(w);
  a.launch();
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  const list = asked(a.settle(r.effects, 1));
  assert.deepEqual(list, [root.position, ...nth(texts, 2, 100), reply.position]);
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
  assert.deepEqual(asked(fx), [root.position, ...old.map((m) => m.position), fresh.position]);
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

test("a drop lets go of the threads that end below `upTo`, gives the messages back, and a page asks them again, delivered again [model L6, design 5.4]", () => {
  const { w, a, texts, ask } = paged(125, undefined, (x) => finished(x));
  a.serve(ask(1).fx, 1);
  a.serve(ask(2).fx, 2);
  const channel = w.s.channel;
  const cut = texts[105]?.position as number;
  const gone = a.link.drop(channel, cut);
  assert.deepEqual(
    hexes(messages(gone)).sort(),
    texts
      .slice(25, 105)
      .flatMap((t) => [toHex(t.ref.name), toHex(t.answer.ref.name)])
      .sort(),
    "the held ones below, and none above",
  );
  assert.equal(a.link.floor(channel), texts[104]?.state.position, "past its last message");
  const again = a.serve(ask(3).fx, 3);
  assert.deepEqual(
    sorted(toldAt(again)),
    texts.slice(55, 105).flatMap((t) => [t.position, t.answer.position, t.state.position]),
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
    [...[root, root.answer, root.state, ...old].map((m) => m.position), from, fresh.position],
    "the dropped members are asked again",
  );
  assert.deepEqual(views(fx), []);
  assert.equal(views(a.serve(fx, 6)).at(-1)?.position, fresh.position);
});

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

test("after a deletion and after a relay restart a drop gives back what it did [#701]", () => {
  const w = world();
  w.prompt(); // never answered: its thread stays
  const gone = finished(w);
  const kept = finished(w);
  const channel = w.s.channel;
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
  // an open thread of two gets
  for (let i = 0; i < 300; i++)
    w.put(w.s.alice.first, w.s.channel, next, { ...head("text"), thread: sealed.ref });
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
  for (let i = 0; i < 60; i++) w.say();
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.serve(page.effects, 1);
  const floor = a.link.floor(w.s.channel);
  assert.equal(
    floor < w.s.wire.items.length - 20,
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

test("an older state of the channel, which no batch asks, moves no floor [running step design 4.2]", () => {
  const w = world();
  for (let i = 0; i < 60; i++) {
    w.say();
    if (i === 45) w.state(working());
  }
  w.state(working());
  const a = app(w);
  a.launch();
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.serve(page.effects, 1);
  const floor = a.link.floor(w.s.channel);
  assert.ok(floor < w.s.wire.items.length - 20);
  a.drop(2);
  w.s.wire.incarnation = fill(8, 16);
  a.serve(a.connect(60_000, 0, a.stubs), 60_000);
  assert.equal(a.link.loaded, true);
  assert.equal(a.link.floor(w.s.channel), floor);
});

test("a page the relay answered 1 or 5 does not move the floor and is not told done [row 7]", () => {
  for (const code of [1, 5] as const) {
    const w = world();
    for (let i = 0; i < 60; i++) w.say();
    const a = app(w);
    a.launch();
    const floor = a.link.floor(w.s.channel);
    const page = a.link.page(w.s.channel, 1);
    assert.ok(typeof page === "object");
    const fx = refusing(a, page.effects, 2, code);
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
  assert.equal(pos.at(-1), fresh.position);
  assert.deepEqual(told, pos, "the thread is told whole");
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

test("a first read cut before its head says nothing of a relay that then starts as another: the screens are those of a new device", () => {
  const w = world();
  const kept = w.s.wire.items.length;
  w.prompt();
  w.say();
  const a = app(w);
  const cut = a.connect(0, 0, (frames) => a.stubs(frames.slice(0, -1)));
  assert.equal(views(cut).length, 0);
  a.drop(1);
  w.s.wire.items.length = kept; // its folder is an earlier one, and it goes on from there
  w.s.wire.incarnation = fill(8, 16);
  w.prompt();
  const fresh = app(w).launch();
  const done = a.serve(a.connect(60_000, 0), 60_000);
  assert.equal(a.link.loaded, true);
  assert.deepEqual(views(done), views(fresh));
  assert.equal(views(done).length, 1);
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
  const root = finished(w); // a session thread started long ago, set `Done`
  const old = Array.from({ length: 60 }, () => finished(w));
  const members = Array.from({ length: 5 }, () => w.say({ thread: root.ref })); // its newest activity
  for (let i = 0; i < 5; i++) w.say();
  const a = app(w);
  a.launch();
  const channel = w.s.channel;
  const page = (now: number) => {
    const r = a.link.page(channel, now);
    assert.ok(typeof r === "object");
    return a.serve(a.settle(r.effects, now), now);
  };
  assert.ok(toldAt(page(1)).includes(root.position), "the page's thread brings its root");
  const home = a.link.floor(channel); // where the history leaves a channel, and where a thread's close drops
  assert.ok(root.position < home && (members[0]?.position as number) >= home);
  assert.deepEqual(
    a.link.drop(channel, home),
    [],
    "the root stays: members above are held, and the first page gave nothing else below",
  );
  page(2);
  assert.deepEqual(
    hexes(messages(a.link.drop(channel, home))).sort(),
    old
      .slice(0, 15)
      .flatMap((t) => [toHex(t.ref.name), toHex(t.answer.ref.name)])
      .sort(),
    "an older page goes, but the newest thread of it, whose state is at the floor, and the root, still named by the members above",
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
  assert.deepEqual(asked(fetch), [root.position, member.position], "the follow fetches the thread");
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
  const list = gets(fx)
    .map((g) => g.positions.map((p) => p.position))
    .find((ps) => ps.includes(root.position));
  assert.ok(list);
  const thread = [root, f.title1, ...Object.values(f), request, withdrawn].map((x) => x.position);
  for (const p of thread) assert.equal(list.includes(p), true, `${p} is asked by the one get`);
  const done = a.serve(fx, 1);
  const told = views(done).map((v) => v.position);
  for (const p of [...thread, reply.position]) assert.equal(told.includes(p), true);
  assert.ok(at(done, "page") > done.findLastIndex((e) => e.do === "deliver"), "with the page");
});

test("thread fields 6.1: a thread the relay refused after the root's got tells nothing of it and ends the page not done; the next page asks the whole of it again [row 7, whole threads]", () => {
  const { w, root, f, reply } = fielded();
  const a = app(w);
  a.launch();
  const r = a.link.page(w.s.channel, 1);
  assert.ok(typeof r === "object");
  const refused: AppEffect[] = [];
  let tries = 0;
  for (let todo = gets(a.settle(r.effects, 1)); todo.length; ) {
    const next = todo.flatMap((g) => {
      if (!g.positions.some((p) => p.position === root.position)) return a.give(answer(w, g), 2);
      tries++;
      return a.give(
        [w.s.wire.got(g.request, root.position), { type: "result", request: g.request, code: 1 }],
        2,
      );
    });
    refused.push(...next);
    todo = gets(next);
  }
  assert.equal(tries, 2, "asked once more after the refusal");
  assert.deepEqual(pages(refused), [{ page: r.page, done: false, root: undefined }]);
  const thread = [root, reply, ...Object.values(f)].map((x) => x.position);
  assert.deepEqual(
    toldAt(refused).filter((p) => thread.includes(p)),
    [],
    "no part of a thread is told",
  );
  const next = a.link.page(w.s.channel, 3);
  assert.ok(typeof next === "object");
  const told = toldAt(a.serve(a.settle(next.effects, 3), 3));
  for (const p of thread) assert.equal(told.includes(p), true);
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
  const live = w.say({ thread: closed.ref });
  assert.deepEqual(asked(a.give(w.s.wire.push(from), 5)), [
    closed.position,
    ...closedFields.map((x) => x.position),
    live.position,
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
    [elsewhere.position, answered.position, from],
    "no field: its thread is fetched whole, as before",
  );
});

test("thread fields 6.6: a title written on each old thread and a note are none of a page's 100 messages and bring no old thread ahead: paging back brings each whole and ends [model thread fields 6 point 6]", () => {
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
  const page = (now: number) => {
    const { fx } = pageOn(w, a, now);
    const done = a.serve(fx, now);
    return { list: asked(fx), ends: pages(done).map((p) => p.done) };
  };
  assert.deepEqual(page(1), { list: texts.slice(-100), ends: [false] });
  assert.equal(a.link.floor(w.s.channel), (texts.at(-101) as number) + 1);
  assert.deepEqual(
    page(2),
    {
      list: [
        ...roots.map((x) => x.position),
        ...texts.slice(0, 50),
        superseded.position,
        ...titles.map((x) => x.position),
        note.position,
      ],
      ends: [true],
    },
    "nothing is left to ask",
  );
  assert.deepEqual(page(3), { list: [], ends: [true] });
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

test("thread fields 6.6: a thread a page of its own gave, its superseded title too, takes no place of the channel's: 100 texts over it are the last page, and the next asks nothing [model thread fields 6 point 6]", () => {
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
  const done = a.serve(a.settle(r.effects, 2), 2);
  assert.deepEqual(
    sorted(asked(done)),
    texts.map((x) => x.position),
  );
  assert.deepEqual(
    pages(done).map((p) => p.done),
    [true],
    "nothing older to ask",
  );
  const again = a.link.page(w.s.channel, 3);
  assert.ok(typeof again === "object");
  assert.deepEqual(asked(a.settle(again.effects, 3)), []);
  assert.equal(old.position < title.position, true);
});

test("a field written on a thread that is not given moves neither the floor nor the pages [local copy design 13]", () => {
  const w = world();
  const root = w.say();
  const texts = Array.from({ length: 150 }, () => w.say());
  const a = app(w);
  a.launch();
  a.serve(pageOn(w, a).fx, 1);
  const floor = a.link.floor(w.s.channel);
  assert.equal(floor, texts[50]?.position);
  const title = field(w, w.s.bot, root.ref, "title");
  const live = a.give(w.s.wire.push(title.position), 2);
  assert.deepEqual([asked(live), toldAt(live)], [[], []], "it asks nothing and is let go");
  assert.equal(a.link.floor(w.s.channel), floor);
  const next = pageOn(w, a, 3).fx;
  assert.deepEqual(asked(next), [root.position, ...nth(texts, 0, 50), title.position]);
});

test("a state set on an old `Done` thread, then a thread panel closed, lets go of no thread it would have kept before", () => {
  const closing = (reset: boolean) => {
    const w = world();
    const old = finished(w);
    const threads = Array.from({ length: 60 }, () => finished(w));
    const a = app(w);
    a.launch();
    a.serve(pageOn(w, a).fx, 1);
    const since = w.s.wire.items.length;
    if (reset) closed(w, old.ref);
    a.give(w.s.wire.push(since), 2);
    const newest = threads.at(-1);
    assert.ok(newest);
    a.serve(a.settle(pageOf(w, a, newest.ref, 3), 3), 3);
    // As the panel's close does (`letGo` of `app/pages/shared/reading/history.ts`).
    const floor = a.link.floor(w.s.channel);
    return { floor, gone: a.link.drop(w.s.channel, floor).length };
  };
  const before = closing(false);
  assert.equal(before.gone, 0, "control: what the page brought stays");
  assert.deepEqual(closing(true), before);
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
/** The relay refuses every `get` in `fx`, and those asked again for it, giving none of their messages. */
function refusing(a: ReturnType<typeof app>, fx: AppEffect[], now: number, code: 1 | 5 = 1) {
  const out = [...fx];
  for (let todo = gets(fx); todo.length; ) {
    const next = todo.flatMap((g) => a.give([{ type: "result", request: g.request, code }], now));
    out.push(...next);
    todo = gets(next);
  }
  return out;
}
const told = (fx: AppEffect[]) => fx.filter((e) => e.do === "states").length;

test("thread state 5.1, 5.2, 5.5 and 5.6: loaded does not wait; then the newest state of every thread, then each thread not done for an app, whole, then states [model, thread state 5, whole threads]", () => {
  const { w, state, stateAt, threadsAt } = stated();
  const a = app(w);
  const first = a.start();
  assert.equal(has(first, "loaded"), true, "nothing of an old thread is in the start set");
  // A bot writes no state, and of two the newest counts; of a thread a deletion took whole nothing is asked.
  const counted = [state.shut, state.checked, state.odd, state.backOther].map((x) => x.position);
  assert.deepEqual(sorted(asked(first)), sorted(counted), "the states alone");
  const second = answers(a, w, first);
  assert.equal(told(second), 0, "the open threads are owed");
  const done = a.serve(second, 1);
  const open = [...stateAt.filter((p) => p !== state.shut.position), ...threadsAt];
  assert.deepEqual(sorted(asked(done)), sorted(open), "each whole, and once");
  const unshown = state.botted.position; // refused: its writer may not send it
  assert.deepEqual(
    sorted(toldAt(done)),
    sorted(open.filter((p) => p !== unshown)),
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
    const done = refused === "digests" ? refusing(a, second, 1) : a.serve(second, 1);
    assert.ok(asked(done).includes(t.open.position), `${refused}: the digests are asked`);
    if (refused === "states")
      assert.ok(asked(done).includes(t.shut.position), "a state not held leaves its thread open");
    assert.equal(told(done), 0, refused);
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
  const active = w.s.wire.items.length;
  const opened = push(t.shut.ref, "active");
  assert.deepEqual(
    sorted(asked(opened)),
    sorted([t.shut.position, t.shut.answer.position, state.shut.position, again, active]),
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
  assert.ok(gets(second).length, "the open threads are in flight");
  const from = w.s.wire.items.length;
  stateField(w, w.s.alice.first, t.shut.ref, "verify");
  const live = a.give(w.s.wire.push(from), 6);
  const shut = [t.shut.position, t.shut.answer.position, state.shut.position, from];
  assert.deepEqual(asked(live), shut);
});

test("thread state 5.7: a restart while the open threads are in flight, after a refused get of the states, still ends with states told", () => {
  const { w } = stated();
  const a = app(w);
  const first = a.start();
  const second = answers(a, w, first, 1); // the states refused: the open threads are asked and not answered
  assert.ok(gets(second).length, "open threads in flight");
  assert.equal(told(second), 0);
  let n = 0;
  for (const [inc, now] of [
    [8, 1],
    [8, 200_000],
  ] as const) {
    a.drop(now);
    w.s.wire.incarnation = fill(inc, 16);
    const fx = a.connect(now + 60_000, w.s.wire.items.length);
    n += told([...fx, ...a.serve(fx, now + 60_000)]);
  }
  assert.equal(n, 1);
});

test("thread state 5.7: a states round the relay refused a get of is made again after a restart that goes on, and states is told once [model copy rule 2]", () => {
  for (const refused of ["states", "digests"] as const) {
    const { w } = stated();
    const a = app(w);
    const first = a.start();
    const second = answers(a, w, first, refused === "states" ? 1 : 0);
    const third = answers(a, w, second, refused === "digests" ? 1 : 0);
    assert.equal(told([...first, ...second, ...third]), 0, refused);
    const again = (incarnation: number, now: number) => {
      a.drop(now);
      w.s.wire.incarnation = fill(incarnation, 16);
      return told(a.serve(a.connect(now + 60_000, w.s.wire.items.length), now + 60_000));
    };
    assert.equal(again(8, 1), 1, refused);
    assert.equal(again(9, 100_000), 0, `${refused}: told already`);
  }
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

test("thread state 5.2: a page waits for its own threads, not for the states of every thread", () => {
  const { w } = crowded({ count: 1100, replies: 0, done: true, after: 0 });
  const a = app(w);
  const [one] = gets(a.start());
  assert.ok(one);
  const page = a.link.page(w.s.channel, 1);
  assert.ok(typeof page === "object");
  a.settle(page.effects, 1);
  const [own] = gets(answerOne(a, w, one));
  assert.equal(own?.positions.length, 50 * 3, "50 threads of two messages, each with its state");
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
 * The record of its thread throws as well, when its thread, its bot or its positions are read.
 * `Reading.stubsOf` and `Reading.records` never throw: the throw is in the analysis that reads the field.
 */
function hostile(
  bad: Bytes,
  position: number,
  field: string,
  { on = "header", during }: { on?: "header" | "stub"; during?: RegExp } = {},
) {
  const { stubsOf: orig, record, records } = Reading.prototype;
  const { stackTraceLimit } = Error;
  if (during) Error.stackTraceLimit = 50; // the step named is further up than the frames kept by default
  const lists = new WeakMap<object, unknown>();
  const wrapped = new WeakMap<object, unknown>();
  const trap =
    (...names: string[]) =>
    (t: object, k: string | symbol) => {
      if (names.includes(String(k)) && (!during || during.test(String(new Error().stack))))
        throw new TypeError("hostile header");
      return Reflect.get(t, k);
    };
  const ofRecord = (r: ThreadRecord): ThreadRecord =>
    toHex(r.channel) === toHex(bad) && r.positions.includes(position)
      ? (new Proxy(r, { get: trap("bot", "positions", "thread") }) as ThreadRecord)
      : r;
  Reading.prototype.records = function (this: Reading, channel: Bytes) {
    return records.call(this, channel).map(ofRecord);
  };
  Reading.prototype.record = function (this: Reading, key: string) {
    const found = record.call(this, key);
    return found && ofRecord(found);
  };
  Reading.prototype.stubsOf = function (this: Reading, channel: Bytes) {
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
    Object.assign(Reading.prototype, { stubsOf: orig, record, records });
    Error.stackTraceLimit = stackTraceLimit;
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
  t.say(); // a thread the start does not give: the other channel has a floor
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
  ["the threads of the first ask", "thread", /#startSet/, (w) => w.say().position],
  ["the positions of the first ask", "type", /at startSet /, (w) => w.say().position],
  ["the states of the second ask", "type", /fallbacks/, (w) => w.say().position],
  [
    "the working threads of the third ask",
    "type",
    /#working/,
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
  ["the states read after loaded", "thread", /#askStates/, (w) => finished(w).position],
  ["the open threads read after loaded", "thread", /#askOpen/, (w) => finished(w).position],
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
    "searchOpen",
    "type",
    "header",
    (s) => {
      const open = s.a.link.searchOpen(1, { scope: {}, older: false }, 1);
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

/** One pass of a message of the broken channel judged free, a state field whose thread's record is hostile to `#opens`, and another channel's text. */
function judged(poisoned: boolean) {
  const { w, say } = twoChannels();
  const root = finished(w); // a prompt, its answer and the owner's `Done`: neither the start set nor the open threads ask it
  const a = app(w);
  assert.equal(has(a.launch(), "loaded"), true);
  const bad = w.bot("text"); // a plain message of the bot: its thread is itself, free once held
  stateField(w, w.s.alice.first, root.ref, "active"); // a state of a thread the screens do not hold: `#opens` reads its record
  const elsewhere = say();
  const undo = poisoned
    ? hostile(w.s.channel, root.position, "thread", { during: /#opens/ })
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
 * A live message covered by a deletion read before it enters the channel's records comes out of `Reading` as no `message`, so no pass
 * reads its thread's record: what reads it next is the owner's call, and its guard catches the throw.
 */
test("unreadable channel 11: a covered live message joins the records with no message told, and the floor's guard catches the throw", () => {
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
    assert.deepEqual(unreadableOf(fx), [], "nothing read it");
    assert.equal(
      noThrow("floor", () => a.link.floor(w.s.channel)),
      0,
    );
    const told = noThrow("a tick", () => a.link.tick(10_000));
    assert.deepEqual(unreadableOf(told), [[toHex(w.s.channel)]], "the channel is told");
    assert.equal(a.link.loaded, true);
  } finally {
    undo();
  }
});

/**
 * Counts what the link keeps by position for a channel. The maps are private and no call shows them, so the Maps the link's own field
 * initializers make are recorded for as long as this runs.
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
        /at (new )?AppLink\b/.test(frames[3] ?? "") // the engine leaves `new` out once it has optimized the constructor
      )
        made.push(this);
    }
  }
  globalThis.Map = Tracked as unknown as MapConstructor;
  return {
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

test("unreadable channel 12: a message a get answers after its channel joined the set is not told", () => {
  const t = twoChannels();
  const { w } = t;
  const root = w.say();
  for (let i = 0; i < 5; i++) w.say();
  t.ask();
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
    a.give(w.s.wire.push(from), 2);
    assert.equal(a.link.floor(w.s.channel), 0);
    // The relay answers the root's get now.
    const fx = a.serve(first, 3);
    assert.deepEqual(unreadableOf(fx), [[toHex(w.s.channel)]]);
    assert.deepEqual(views(fx), [], "neither the root nor the reply is told");
    assert.equal(comingIn(fx, w.s.channel), false, "and nothing of it waits");
  } finally {
    undo();
  }
});

/** What a run of `scope` says on `a` at its first batch: how many items it has to read, and how many channels could not be. */
const searchOn = (a: ReturnType<typeof app>, run: number, scope: SearchScope) => {
  const r = a.link.searchOpen(run, { scope, older: false }, 1);
  if (typeof r === "string") return r;
  const [found] = r.effects.flatMap((e) => (e.do === "found" ? [e] : []));
  return [found?.total, found?.unreadable];
};

test("unreadable channel 13: a search counts the channels of its scope in the set, one that joins it as the run begins too", () => {
  const s = afterLoaded("type");
  try {
    const { a, w, other, open } = s;
    const broken = w.s.channel;
    const all = searchOn(a, 1, {}); // the throw is inside this call
    assert.ok(Array.isArray(all) && (all[0] ?? 0) > 0, "the others answer");
    assert.equal(all[1], 1);
    assert.deepEqual(searchOn(a, 2, { channel: broken }), [0, 1]);
    assert.deepEqual(searchOn(a, 3, { channel: broken, root: open.ref }), [0, 1]);
    assert.deepEqual(searchOn(a, 4, { channel: other }), all.with(1, 0));
    assert.equal(searchOn(a, 5, { channel: fill(9, 32) }), "bad-input", "a channel nobody read");
    assert.deepEqual(searchOn(a, 6, {}), all, "a channel in the set counts once");
  } finally {
    s.undo();
  }
});

test("unreadable channel 13: the thread scope in a channel that throws on its root is no refusal: the channel counts", () => {
  const s = afterLoaded("thread");
  try {
    const { a, w, open } = s;
    for (const run of [1, 2])
      assert.deepEqual(searchOn(a, run, { channel: w.s.channel, root: open.ref }), [0, 1]);
  } finally {
    s.undo();
  }
});

test("unreadable channel 13: the space in the set is not a channel a search skipped", () => {
  const { w } = twoChannels();
  w.prompt();
  const home = w.inSpace("text", "{}");
  const undo = hostile(w.home.id, home, "type");
  try {
    const a = app(w);
    const fx = noThrow("the start", () => a.launch());
    assert.equal(has(fx, "loaded"), true);
    assert.deepEqual(unreadableOf(fx), [[toHex(w.home.id)]], "control: the space is in the set");
    assert.equal(searchOn(a, 1, {})?.[1], 0);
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
  test(`unreadable channel 16 (${order}): a channel that enters the set while a pass is judged, with other waiting threads of it, throws nothing`, () => {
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
    stateField(w, w.s.alice.first, r1.ref, "active"); // a state field of thread r1: the pass asks `#opens` of it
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

// What the app link keeps in order (issue 703): each test holds one line that moving the code could reorder or drop.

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

test("ORDER fetchrest: a start whose last get the link refuses runs the rest duties in the call of loaded", (_ctx) => {
  const w = world();
  finished(w);
  const listed = Reading.prototype.listed;
  // Each reading refuses the lists of no thread, so the start ends inside `#fetch`.
  Reading.prototype.listed = function (this: Reading, positions, thread) {
    return thread !== undefined && listed.call(this, positions, thread);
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

/**
 * The app link of `w` going on from what a reading of the wire as it stands would have saved (local copy design 6), with nothing kept
 * of `threads` but their records, as of threads the copy holds no more; those in `whole` are saved as to be asked whole. The link
 * saves no point of its own yet.
 */
function resumed(
  ctx: TestContext,
  w: World,
  threads: readonly { ref: Reference; positions: number[] }[],
  whole = threads,
) {
  const me = w.s.alice.first;
  const who = { ...w.s.who, self: me.id, receiving: receivingOf(me), light: true as const };
  const from = new Reading(who, newKept(), {});
  play(from, [w.s.wire.served(), ...w.s.wire.readLight()]);
  const saved = from.point({ has: () => false });
  assert.ok(saved);
  const gone = new Set(threads.flatMap((t) => t.positions));
  const keys = whole.map((t) => idKey(w.s.channel) + refKey(t.ref));
  const point = {
    ...saved,
    stubs: saved.stubs.filter((x) => !gone.has(x.position)),
    toFetch: saved.toFetch.filter((p) => !gone.has(p)),
    toFetchWhole: keys,
    unfiled: keys,
  };
  const take = Reading.prototype.take;
  let restored = false;
  Reading.prototype.take = function (this: Reading, f) {
    if (f.type === "served" && !restored) {
      restored = true;
      this.kept.head = from.kept.head;
      this.restore(point);
    }
    return take.call(this, f);
  };
  ctx.after(() => {
    Reading.prototype.take = take;
  });
  const a = app(w);
  /** What came since the point, taken live. */
  const push = (since: number, now = 0) => a.give(w.s.wire.push(since), now);
  return { ...a, push, start: (now = 0) => a.connect(now, point.position) };
}

/** `w` with `count` answered prompts, and the positions of each thread: nothing of them is left to fetch at a saved point. */
function answered(w: World, count = 1) {
  return Array.from({ length: count }, () => {
    const root = w.prompt();
    const answer = w.bot("not-run", { re: root.ref, thread: root.ref });
    return { ...root, positions: [root.position, answer.position] };
  });
}

/** A reply of the bot's in the thread `t`, its position counted among the thread's. */
function reply(w: World, t: ReturnType<typeof answered>[number]) {
  const m = w.bot("text", { thread: t.ref });
  t.positions.push(m.position);
  return m;
}

test("a thread to be asked whole is asked at the rest, and told once all of it is answered [model copy rule 1]", (ctx) => {
  const w = world();
  const [t] = answered(w);
  assert.ok(t);
  const a = resumed(ctx, w, [t]);
  reply(w, t);
  const first = a.start();
  assert.deepEqual(askedLists(first), [t.positions]);
  assert.deepEqual(toldAt(first), []);
  const done = a.serve(first);
  assert.deepEqual(toldAt(done), t.positions);
  assert.deepEqual(asked(done), t.positions, "no position is asked a second time");
});

test("what the start asks of a thread to be asked whole waits for it, and is not asked by itself [model copy rule 1]", (ctx) => {
  const w = world();
  const root = w.prompt(); // not answered: the start waits for its thread
  const t = { ...root, positions: [root.position] };
  reply(w, t);
  const a = resumed(ctx, w, [{ ...t, positions: t.positions.slice(1) }]);
  const first = a.start();
  assert.deepEqual(askedLists(first), [t.positions]);
  assert.equal(has(first, "loaded"), false, "the start waits for the thread");
  const done = a.serve(first);
  assert.deepEqual(toldAt(done), t.positions);
  assert.deepEqual(asked(done), t.positions);
  assert.equal(has(done, "loaded"), true);
});

test("a thread over 256 held in part is asked in lots, and nothing of it is told or asked by itself before the last [model copy rule 4]", (ctx) => {
  const w = world();
  const [t] = answered(w);
  assert.ok(t);
  for (let i = 0; i < 300; i++) reply(w, t);
  const a = resumed(ctx, w, [t]);
  reply(w, t);
  const first = a.start();
  const [one, two] = gets(first);
  assert.ok(one && two && gets(first).length === 2);
  assert.deepEqual(askedLists(first), [t.positions.slice(0, 256), t.positions.slice(256)]);
  const early = a.give(answer(w, one), 0);
  assert.deepEqual(toldAt(early), []);
  assert.deepEqual(gets(early), [], "what the first lot gave is not asked again alone");
  const done = a.give(answer(w, two), 0);
  assert.deepEqual(toldAt(done), t.positions);
  assert.deepEqual(gets(done), []);
});

test("a rest while a thread is being asked does not ask it again, and what came meanwhile is told with it [model copy rule 4]", (ctx) => {
  const w = world();
  const [t] = answered(w);
  assert.ok(t);
  const a = resumed(ctx, w, [t]);
  reply(w, t);
  const first = a.start();
  const since = w.s.wire.items.length;
  reply(w, t);
  const live = a.push(since);
  assert.deepEqual(gets(live), []);
  assert.deepEqual(toldAt(live), [], "held until the thread is given");
  assert.deepEqual(toldAt(a.serve(first)), t.positions);
});

test("threads are asked together, 256 positions a get, and what is past the window goes as it frees, at the positions its thread has then [model copy rule 4]", (ctx) => {
  const w = world();
  const threads = answered(w, 5);
  const a = resumed(ctx, w, threads);
  for (const t of threads.slice(0, 4)) for (let i = 0; i < 254; i++) reply(w, t);
  const first = a.start();
  const last = threads[4] as (typeof threads)[number];
  assert.deepEqual(
    askedLists(first),
    threads.slice(0, 4).map((t) => t.positions),
  );
  const since = w.s.wire.items.length;
  reply(w, last);
  assert.deepEqual(gets(a.push(since)), []);
  const next = a.give(answer(w, gets(first)[0] as Sent<"get">), 0);
  assert.deepEqual(askedLists(next), [last.positions]);
});

test("a fetch ends with its connection and is asked again, with what came meanwhile [model copy rule 6]", (ctx) => {
  const w = world();
  const [t] = answered(w);
  assert.ok(t);
  const a = resumed(ctx, w, [t]);
  reply(w, t);
  a.start();
  a.drop(5);
  const since = w.s.wire.items.length;
  reply(w, t);
  const again = a.connect(60_000, since);
  // Asked once the relay serves: what the resume then reads is held and given after the thread.
  assert.deepEqual(askedLists(again), [t.positions.slice(0, -1)]);
  assert.deepEqual(toldAt(a.serve(again, 60_000)), t.positions);
});

test("a thread's get refused is asked once more, and then at the next rest", (ctx) => {
  const w = world();
  const [t] = answered(w);
  assert.ok(t);
  const a = resumed(ctx, w, [t]);
  reply(w, t);
  const first = a.start();
  const refuse = (fx: AppEffect[]) => a.give(answer(w, gets(fx)[0] as Sent<"get">, 1), 0);
  const second = refuse(first);
  assert.deepEqual(askedLists(second), [t.positions]);
  const third = refuse(second);
  assert.deepEqual(gets(third), [], "no loop, and nothing of the thread by itself");
  const since = w.s.wire.items.length;
  reply(w, t);
  const live = a.push(since);
  assert.deepEqual(askedLists(live), [t.positions]);
  assert.deepEqual(toldAt(a.serve(live)), t.positions);
});

test("a message held for its thread is asked with it, by a page too", (ctx) => {
  const w = world();
  const [t] = answered(w);
  assert.ok(t);
  const a = resumed(ctx, w, [t]);
  reply(w, t);
  const first = a.start();
  const since = w.s.wire.items.length;
  const _held = reply(w, t);
  a.push(since);
  const page = a.link.page(w.s.channel, 1, t.ref);
  assert.ok(typeof page === "object");
  const owed = a.settle(page.effects, 1);
  assert.deepEqual(gets(owed), [], "neither refused nor asked by itself");
  assert.deepEqual(pages(owed), []);
  const done = a.serve(first, 1);
  assert.deepEqual(toldAt(done), t.positions);
  assert.deepEqual(pages(done), [{ page: page.page, done: true, root: t.ref }]);
});

test("a message held for a thread that no rest has listed yet has it asked, and is never asked by itself", (ctx) => {
  const w = world();
  // A thread of no talk, refused to the start: its first message makes it one to keep, held in part.
  const root = w.say({ ...head("control"), to: w.s.bot.id });
  const t = { ...root, positions: [root.position] };
  const a = resumed(ctx, w, [t], []);
  refusing(a, a.start(), 0);
  const since = w.s.wire.items.length;
  reply(w, t);
  reply(w, t);
  // Both messages in one chunk, and the head after it: the history asks for the thread before the reading lists it.
  const frames = w.s.wire.push(since);
  const early = a.chunk(frames.slice(0, -1), 0);
  assert.deepEqual(askedLists(early), [t.positions]);
  assert.deepEqual(toldAt(early), []);
  const rested = a.give(frames.slice(-1), 0);
  assert.deepEqual(gets(rested), []);
  assert.deepEqual(toldAt(a.serve(early)), t.positions);
});

test("a page waiting for a held message ends when its thread is refused twice", (ctx) => {
  const w = world();
  const [t] = answered(w);
  assert.ok(t);
  const a = resumed(ctx, w, [t]);
  reply(w, t);
  const first = a.start();
  const since = w.s.wire.items.length;
  reply(w, t);
  a.push(since);
  const page = a.link.page(w.s.channel, 1, t.ref);
  assert.ok(typeof page === "object");
  a.settle(page.effects, 1);
  const second = a.give(answer(w, gets(first)[0] as Sent<"get">, 1), 1);
  const third = a.give(answer(w, gets(second)[0] as Sent<"get">, 1), 1);
  assert.deepEqual(gets(third), []);
  assert.deepEqual(pages(third), [{ page: page.page, done: false, root: t.ref }]);
});

test("a thread refused twice is asked whole again by a page, never in part", (ctx) => {
  const w = world();
  const [t] = answered(w);
  assert.ok(t);
  const a = resumed(ctx, w, [{ ...t, positions: t.positions.slice(1) }]); // its root alone is held
  reply(w, t);
  let fx = a.start();
  // The start's steps that owe a position of it each ask it whole: refused every time, they come to an end.
  for (let i = 0; i < 10 && gets(fx).length; i++) {
    assert.deepEqual(askedLists(fx), [t.positions]);
    fx = answers(a, w, fx, 1, 0);
  }
  assert.deepEqual(gets(fx), []);
  const page = a.link.page(w.s.channel, 1, t.ref);
  assert.ok(typeof page === "object");
  const owed = a.settle(page.effects, 1);
  assert.deepEqual(askedLists(owed), [t.positions]);
  const done = a.serve(owed, 1);
  assert.deepEqual(toldAt(done), t.positions);
  assert.deepEqual(pages(done), [{ page: page.page, done: true, root: t.ref }]);
});

/** An answered prompt and two messages that say the same sender, run and counter, of which only the first counts. */
function doubled(w: World) {
  const [t] = answered(w);
  assert.ok(t);
  const over = { thread: t.ref, name: fill(77, 16), counter: 900 };
  const [first, second] = [w.bot("text", over), w.bot("text", over)];
  t.positions.push(first.position, second.position);
  return { t, first, second };
}

test("a relay that refuses a thread twice does not have the second of two messages taken for the first [model copy rule 6]", (ctx) => {
  const w = world();
  const { t, first } = doubled(w);
  const a = resumed(ctx, w, [{ ...t, positions: [first.position] }]);
  let fx = a.start();
  for (let i = 0; i < 2; i++) fx = answers(a, w, fx, 1, 0);
  const out = a.serve(fx);
  const page = a.link.page(w.s.channel, 1, t.ref);
  assert.ok(typeof page === "object");
  out.push(...a.serve(a.settle(page.effects, 1), 1));
  const since = w.s.wire.items.length;
  w.say();
  out.push(...a.serve(a.push(since)));
  assert.deepEqual(
    toldAt(out).filter((p) => t.positions.includes(p)),
    t.positions.slice(0, -1),
  );
});

test("a position its thread answered with a tombstone is not asked again by itself", (ctx) => {
  const w = world();
  const root = w.prompt(); // not answered: the start waits for its thread
  const t = { ...root, positions: [root.position] };
  reply(w, t);
  const a = resumed(ctx, w, [{ ...t, positions: t.positions.slice(1) }]);
  const [g] = gets(a.start());
  assert.ok(g);
  const item = w.s.wire.items[t.position];
  assert.ok(item?.kind === 4);
  const m = decodeMessage(item.signed);
  assert.ok(m.ok);
  const { sender, name, re, thread } = m.value.header;
  const tomb: Frame = {
    type: "got",
    request: g.request,
    position: t.position,
    kind: 5,
    tombstone: {
      id: signedId(platform, item.signed),
      kind: 4,
      channel: w.s.channel,
      header: { sender, name, re, thread },
    },
  };
  const [, ...others] = answer(w, g);
  const done = a.give([tomb, ...others], 0);
  assert.deepEqual(askedLists(done), []);
  assert.equal(has(done, "loaded"), true);
});

for (const [gone, of] of [
  ["a reply", (t: number[]) => t.slice(-1)],
  ["its root", (t: number[]) => t.slice(0, 1)],
  ["every header of it", (t: number[]) => t],
] as const)
  test(`loaded waits for a working thread that is being asked whole, ${gone} gone from memory`, (ctx) => {
    const w = world();
    const [t] = answered(w);
    assert.ok(t);
    reply(w, t);
    w.state(working(t.ref));
    // The prompt is answered: the thread reads closed, and only the bot's state names it working.
    const a = resumed(ctx, w, [{ ...t, positions: of(t.positions) }]);
    const start = a.start();
    const all = gets(start);
    const whole = all.find((g) => g.positions.length === t.positions.length);
    assert.ok(whole);
    assert.deepEqual(
      whole.positions.map((p) => p.position),
      t.positions,
    );
    const others = all.filter((g) => g !== whole);
    const early = others.flatMap((g) => a.give(answer(w, g), 0));
    assert.equal(has([...start, ...early], "loaded"), false, "the thread is still owed");
    const done = a.give(answer(w, whole), 0);
    assert.equal(has(done, "loaded"), true);
    assert.deepEqual(toldAt(done), t.positions);
    assert.ok(at(done, "deliver") < at(done, "loaded"));
  });

// ---- A thread reaches the screens one way (local copy design 7 and 13): whole, from memory, the copy or the relay ----

/** What the link keeps of the threads it was given, in memory: a `CopyPort` that loses nothing. */
function memoryCopy() {
  const threads = new Map<string, Map<number, CopyItem>>();
  const copy: CopyPort = {
    launch: () => undefined,
    thread: (key) => {
      const held = threads.get(key);
      return held && [...held.values()].sort((a, b) => a.position - b.position);
    },
    took: (key, items) => {
      const held = threads.get(key) ?? new Map<number, CopyItem>();
      threads.set(key, held);
      for (const item of items) held.set(item.position, item);
    },
    filled: () => {},
    save: () => {},
    scrub: () => {},
    leave: () => false,
    dropped: () => {},
    reset: () => true,
  };
  return { copy: () => copy, threads };
}

/** Asks the page of the thread rooted at `root`. */
const pageOf = (w: World, a: ReturnType<typeof app>, root: Reference, now: number) => {
  const r = a.link.page(w.s.channel, now, root);
  assert.ok(typeof r === "object", String(r));
  return r.effects;
};

test("a page brings the newest threads whole, the one that reaches 100 messages too, and the floor is above the newest thread not given [local copy design 7]", () => {
  const w = world();
  const old = finished(w);
  const long = finished(w);
  const notes = Array.from({ length: 300 }, () => w.bot("text", { thread: long.ref }));
  const threads = Array.from({ length: 49 }, () => finished(w)); // 98 messages, and a state each that is none
  const a = app(w);
  const loaded = a.launch();
  assert.deepEqual(toldAt(loaded), [], "every thread is `Done`: the start shows none");
  const end = (t: typeof old | undefined) => (t?.answer.position as number) + 1;
  assert.equal(a.link.floor(w.s.channel), end(threads[48]), "the state after it is no message");
  const { page, fx } = pageOn(w, a);
  assert.deepEqual(
    askedLists(fx).map((list) => list.length),
    [256, 147 + 303 - 256],
    "as few gets as the positions take",
  );
  const done = a.serve(fx, 1);
  const whole = [long, ...threads].flatMap((t) => [
    t.position,
    t.answer.position,
    t.state.position,
  ]);
  assert.deepEqual(sorted(toldAt(done)), sorted([...whole, ...notes.map((n) => n.position)]));
  assert.ok(at(done, "page") > done.findLastIndex((e) => e.do === "deliver"));
  assert.deepEqual(pages(done), [{ page, done: false, root: undefined }]);
  assert.equal(a.link.floor(w.s.channel), end(old));
  const second = a.serve(pageOn(w, a, 2).fx, 2);
  assert.deepEqual(toldAt(second), [old.position, old.answer.position, old.state.position]);
  assert.equal(pages(second)[0]?.done, true);
  assert.equal(a.link.floor(w.s.channel), 0);
});

test("nothing of a thread is told before all of it: not at its first get, nor with a live message of it [local copy design 7]", () => {
  const w = world();
  const root = finished(w);
  const notes = Array.from({ length: 300 }, () => w.bot("text", { thread: root.ref }));
  closed(w, root.ref);
  const a = app(w);
  a.launch();
  const { fx } = pageOn(w, a);
  const [one, two] = gets(fx);
  assert.ok(one && two);
  assert.deepEqual(toldAt(a.give(answer(w, one), 1)), []);
  const since = w.s.wire.items.length;
  const live = w.bot("text", { thread: root.ref });
  assert.deepEqual(toldAt(a.give(w.s.wire.push(since), 1)), [], "it waits for the rest");
  const done = a.give(answer(w, two), 1);
  const told = toldAt(done);
  assert.equal(told.length, 3 + notes.length + 1 + 1);
  assert.deepEqual(
    told,
    told.toSorted((x, y) => x - y),
  );
  assert.equal(told.at(-1), live.position);
});

test("a thread dropped is above the floor no more, and a page brings it again whole [local copy design 13]", () => {
  const w = world();
  const t = finished(w);
  const a = app(w);
  a.launch();
  a.serve(pageOn(w, a).fx, 1);
  assert.equal(a.link.floor(w.s.channel), 0);
  assert.equal(a.link.drop(w.s.channel).length, 3);
  assert.equal(a.link.floor(w.s.channel), t.answer.position + 1);
  const again = a.serve(pageOn(w, a, 2).fx, 2);
  assert.deepEqual(toldAt(again), [t.position, t.answer.position, t.state.position]);
  assert.equal(a.link.floor(w.s.channel), 0);
});

test("a page comes from the copy with nothing asked of the relay, a step of it marked `alone` until the thread is opened [local copy design 7]", () => {
  const w = world();
  const root = w.prompt();
  const start = w.bot("started", { re: root.ref, thread: root.ref });
  const line = w.bot("line", { re: start.ref, thread: root.ref });
  const change = w.bot("line-change", { closes: true, re: line.ref, thread: root.ref });
  const end = w.bot("text", { closes: true, re: start.ref, thread: root.ref });
  closed(w, root.ref);
  const { copy, threads } = memoryCopy();
  const a = app(w, { copy });
  a.launch();
  const first = a.serve(pageOn(w, a).fx, 1);
  assert.equal(
    views(first).some((v) => v.alone),
    false,
    "the relay gave its changes too",
  );
  assert.equal(a.link.drop(w.s.channel).length, 6);
  threads.get(keyIn(w, root.ref))?.delete(change.position); // what a copy keeps nothing of
  const again = pageOn(w, a, 2).fx;
  assert.deepEqual(gets(again), [], "nothing is asked");
  assert.deepEqual(toldAt(again).slice(1, 4), [start.position, line.position, end.position]);
  assert.deepEqual(
    views(again).map((v) => v.alone),
    [undefined, undefined, true, undefined, undefined],
  );
  assert.equal(views(again)[0]?.stepped, 1_700_000_000_000, "when a step last changed");
  assert.equal(pages(again)[0]?.done, true);
  const r = a.link.page(w.s.channel, 3, root.ref);
  assert.ok(typeof r === "object");
  const whole = a.serve(a.settle(r.effects, 3), 3);
  assert.deepEqual(
    toldAt(whole),
    [root.position, line.position, change.position],
    "the first message with no time of a step, the step again, and its change",
  );
  assert.deepEqual(
    views(whole).map((v) => [v.alone, v.again]),
    [
      [undefined, true],
      [undefined, true],
      [undefined, false],
    ],
  );
});

test("a live message of a thread the copy holds brings it from there [local copy design 7]", () => {
  const w = world();
  const t = finished(w);
  const { copy } = memoryCopy();
  const a = app(w, { copy });
  a.launch();
  a.serve(pageOn(w, a).fx, 1);
  a.link.drop(w.s.channel);
  const since = w.s.wire.items.length;
  const live = w.bot("text", { thread: t.ref });
  const fx = a.give(w.s.wire.push(since), 2);
  assert.deepEqual(gets(fx), []);
  assert.deepEqual(toldAt(fx), [t.position, t.answer.position, t.state.position, live.position]);
});

test("what a deletion takes of a thread is not told from the copy, which still holds it [local copy design 9]", () => {
  const w = world();
  const t = finished(w);
  const extra = w.bot("text", { thread: t.ref });
  const { copy } = memoryCopy();
  const a = app(w, { copy });
  a.launch();
  a.serve(pageOn(w, a).fx, 1);
  a.link.drop(w.s.channel);
  const gone = a.link.deleteMessages(w.s.channel, [extra.ref], 2);
  assert.ok(typeof gone === "object");
  a.settle(gone.effects, 2);
  const fx = pageOn(w, a, 3).fx;
  assert.deepEqual(toldAt(fx), [t.position, t.answer.position, t.state.position]);
});

test("a thread that holds controls alone is on the screens once the channel is read, which the Panels sweep does [local copy design 13]", () => {
  const w = world();
  const ask = w.say({ ...head("control"), to: w.s.bot.id });
  const start = w.bot("started", { re: ask.ref, thread: ask.ref });
  const said = w.bot("control-answer", { closes: true, re: start.ref, thread: ask.ref });
  const a = app(w);
  const read = [...a.launch(), ...a.serve(pageOn(w, a).fx, 1)];
  assert.deepEqual(toldAt(read), [ask.position, start.position, said.position]);
});

test("a thread with nothing left takes no place in a page and holds no floor", () => {
  const w = world();
  const t = finished(w);
  const later = finished(w);
  deletes(w, [t.ref, t.answer.ref, t.state.ref]);
  const a = app(w);
  const gone = [t, t.answer, t.state].map((m) => erasing(w, m.position));
  a.serve(a.connect(0, 0, (frames) => gone.reduce((left, erase) => erase(left), frames)));
  const { fx } = pageOn(w, a);
  assert.deepEqual(asked(fx), [later.position, later.answer.position, later.state.position]);
  a.serve(fx, 1);
  assert.equal(a.link.floor(w.s.channel), 0);
});

test("the newest message a deletion took moves the floor down to the one before it", () => {
  const w = world();
  const t = finished(w);
  const last = w.bot("text", { thread: t.ref });
  w.say();
  const a = app(w);
  a.launch();
  a.serve(pageOn(w, a).fx, 1);
  const since = w.s.wire.items.length;
  deletes(w, [last.ref]);
  a.give(w.s.wire.push(since), 2);
  a.link.drop(w.s.channel);
  assert.equal(a.link.floor(w.s.channel), t.answer.position + 1);
});

test("a thread a refused get held with others is refused with them, and a page asks each again", () => {
  const w = world();
  const texts = Array.from({ length: 3 }, () => w.say());
  const a = app(w);
  a.launch();
  const refuse = (fx: AppEffect[]) => a.give(answer(w, gets(fx)[0] as Sent<"get">, 1), 1);
  const second = refuse(pageOn(w, a).fx);
  assert.deepEqual(askedLists(second), [nth(texts, 0, 3)], "asked once more, together");
  const end = refuse(second);
  assert.deepEqual([gets(end), toldAt(end)], [[], []]);
  assert.deepEqual(
    pages(end).map((p) => p.done),
    [false],
  );
  assert.deepEqual(toldAt(a.serve(pageOn(w, a, 2).fx, 2)), nth(texts, 0, 3));
});

/** 250 texts between people after an older one, the first page of them read: what is answered in `old` is on its way until `serve`. */
function answeredBelow() {
  const w = world();
  const old = w.say();
  const texts = Array.from({ length: 250 }, () => w.say());
  const a = app(w);
  a.launch();
  a.link.floor(w.s.channel);
  a.link.floor(w.s.channel, undefined, true);
  a.serve(pageOn(w, a).fx, 1);
  const since = w.s.wire.items.length;
  const reply = w.say({ thread: old.ref });
  const fx = a.give(w.s.wire.push(since), 2);
  assert.deepEqual(asked(fx), [old.position, reply.position]);
  return { w, old, texts, a, reply, fx };
}
const below = (texts: { position: number }[], n: number) =>
  (texts.at(-n - 1)?.position as number) + 1;

test("a live message of a thread not given moves neither floor up, and the pages still move them down [local copy design 7]", () => {
  const { w, texts, a, fx } = answeredBelow();
  const floors = () =>
    [undefined, true as const].map((o) => a.link.floor(w.s.channel, undefined, o));
  assert.deepEqual(floors(), [below(texts, 100), below(texts, 100)]);
  // The page takes the thread on its way too, and ends with it.
  const next = pageOn(w, a, 3);
  a.serve(next.fx, 3);
  assert.deepEqual(floors(), [below(texts, 198), below(texts, 198)]);
  a.serve(fx, 3);
  const last = pageOn(w, a, 4);
  assert.equal(pages(a.serve(last.fx, 4))[0]?.done, true);
  assert.deepEqual(floors(), [0, 0]);
});

test("a drop spares what the channel without `Done` reached, with an older text answered meanwhile [V2]", () => {
  const { w, a } = answeredBelow();
  assert.deepEqual(a.link.drop(w.s.channel), []);
  assert.ok(a.link.floor(w.s.channel) < w.s.wire.items.length - 100, "nothing went: it stays too");
});

test("a drop that takes threads lets the floor go up to the newest of them [local copy design 13]", () => {
  const { w, texts, a, reply, fx } = answeredBelow();
  a.serve(fx, 2);
  const last = texts.at(-1)?.position as number;
  assert.equal(a.link.drop(w.s.channel, last).length, 0, "the texts were reached");
  const done = finished(w);
  a.serve(a.give(w.s.wire.push(done.position), 3), 3);
  assert.equal(a.link.floor(w.s.channel), below(texts, 100));
  assert.equal(a.link.drop(w.s.channel).length, 3);
  assert.equal(a.link.floor(w.s.channel), done.answer.position + 1);
  assert.ok(reply.position < done.position);
});

for (const gone of ["a thread below them", "no thread, a bot's state alone"])
  test(`a drop that takes ${gone} moves no floor up, with an older text answered meanwhile [local copy design 13]`, () => {
    const w = world();
    const old = w.say();
    const root = finished(w);
    const states = [w.state(working()), w.state(working())];
    const texts = Array.from({ length: 250 }, () => w.say());
    const a = app(w);
    a.launch();
    const floors = () =>
      [undefined, true as const].map((o) => a.link.floor(w.s.channel, undefined, o));
    a.serve(pageOn(w, a).fx, 1);
    if (gone === "a thread below them") {
      const opened = a.link.page(w.s.channel, 1, root.ref);
      assert.ok(typeof opened === "object");
      a.serve(a.settle(opened.effects, 1), 1);
    }
    const before = floors();
    assert.deepEqual(before, [below(texts, 100), below(texts, 100)]);
    const since = w.s.wire.items.length;
    w.say({ thread: old.ref });
    const fx = a.give(w.s.wire.push(since), 2);
    const went = a.link.drop(w.s.channel, before[0]).length;
    assert.equal(went > 0, true);
    assert.deepEqual(floors(), before);
    a.serve(fx, 3);
    assert.deepEqual(floors(), before);
    assert.ok(states.every((p) => p < (before[0] as number)));
  });

test("a floor asked before the start set is answered is not kept: it says nothing of what the channel holds", () => {
  const w = world();
  const done = finished(w);
  const turn = w.prompt();
  const a = app(w);
  const floor = () => a.link.floor(w.s.channel);
  assert.equal(floor(), 0, "with no record read");
  const first = a.start();
  assert.equal(a.link.loaded, false);
  floor();
  const all = a.serve(first);
  assert.equal(a.link.loaded, true);
  assert.deepEqual(toldAt(all), [turn.position]);
  assert.equal(floor(), done.answer.position + 1);
  assert.equal(pages(a.serve(pageOn(w, a).fx, 1))[0]?.done, true);
  assert.equal(floor(), 0);
});

test("a channel is not left coming once what a refused get held was given with its threads", () => {
  const w = world();
  const roots = [finished(w), finished(w), finished(w)];
  const states = roots.map((r) => r.state.position);
  const a = app(w);
  const all: AppEffect[] = [];
  let refused = 0;
  let fx = a.start();
  while (gets(fx).length) {
    all.push(...fx);
    fx = gets(fx).flatMap((g) => {
      const ofStates = !refused && g.positions.every((p) => states.includes(p.position));
      if (ofStates) refused++;
      return a.give(answer(w, g, ofStates ? 1 : 0), 1);
    });
  }
  all.push(...fx);
  assert.equal(refused, 1, "the states' get");
  const whole = roots.flatMap((r) => [r.position, r.answer.position, r.state.position]);
  assert.deepEqual(sorted(toldAt(all)), whole);
  const coming = all.filter((e) => e.do === "coming").at(-1);
  assert.deepEqual(coming, { do: "coming", all: false, channels: [] });
  // Nor is it asked again for it by a relay that starts again.
  a.drop(5);
  w.s.wire.incarnation = fill(8, 16);
  assert.deepEqual(asked(a.connect(60_000, w.s.wire.items.length)), []);
});

test("what the earlier gets of a long thread brought waits in its batch: no count says it is on its way before the last answer", () => {
  const w = world();
  const root = finished(w);
  const notes = Array.from({ length: 300 }, () => w.bot("text", { thread: root.ref }));
  const a = app(w);
  a.launch();
  const [one, two] = gets(pageOn(w, a).fx);
  assert.ok(one && two);
  const late = [...a.give(answer(w, one), 1), ...a.give(answer(w, two).slice(0, -1), 1)];
  assert.deepEqual([toldAt(late), late.filter((e) => e.do === "coming")], [[], []]);
  const end = a.give(answer(w, two).slice(-1), 1);
  assert.equal(toldAt(end).length, 3 + notes.length);
  assert.equal(has(end, "coming"), false);
});
