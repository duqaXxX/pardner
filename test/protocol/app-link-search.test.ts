/**
 * The message search's protocol part (search design 3.1, 3.2, 3.5, 4.1; unit U1): the candidates chosen from the stubs, the batches the link
 * opens and tells as `found`, their routing by request, the answer table and the order beside the pages, on real bytes and the frames of
 * `reading-world.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../src/protocol/bytes.ts";
import { encodeDeletion } from "../../src/protocol/deletion.ts";
import { recipientsOf } from "../../src/protocol/device-log.ts";
import { sealEpochKey } from "../../src/protocol/epochs.ts";
import { decodeFrame, type Frame } from "../../src/protocol/frames.ts";
import type { AppEffect, MessageView } from "../../src/protocol/index.ts";
import { spaceNonce } from "../../src/protocol/member-log.ts";
import {
  answerName,
  type MessageHeader,
  type Reference,
  sealMessage,
} from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { Reading } from "../../src/protocol/reading.ts";
import { platform } from "../relay/support.ts";
import { fill, type Keyed, signedBy } from "../relay/world.ts";
import { rig } from "./app-link-rig.ts";
import { addChannel, kinds, play, scene } from "./reading-world.ts";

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
const asked = (g: Sent<"get">) => g.positions.map((p) => p.position);
const views = (fx: AppEffect[]): MessageView[] =>
  fx.flatMap((e) => (e.do === "deliver" && e.out.do === "message" ? [e.out] : []));
type Found = Extract<AppEffect, { do: "found" }>;
const founds = (fx: AppEffect[]): Found[] => fx.flatMap((e) => (e.do === "found" ? [e] : []));

const named = (n: number): Bytes => Uint8Array.from([n >> 8, n & 255, ...new Array(14).fill(7)]);
const T0 = 1_700_000_000_000;

/**
 * alice's first device as the app, her space, a conversation channel with its epoch, and writers that put messages with a body of their own on
 * the wire: `say` her text, `prompt` her prompt to the bot, `bot` the bot's. A message's time is `T0` plus a second for each one before it.
 */
function world() {
  const s = scene();
  const home = addChannel(s, spaceNonce(platform, s.alice.id));
  const homeEpoch = home.epoch();
  const epoch = s.epoch();
  let counter = 0;
  const put = (
    from: Keyed,
    channel: Bytes,
    e: { id: Bytes; key: Bytes },
    over: Partial<MessageHeader> = {},
    content = "{}",
  ) => {
    const n = ++counter;
    const position = s.wire.put(
      4,
      signedBy(
        from,
        sealMessage(
          platform,
          e.key,
          {
            channel,
            counter: n,
            epoch: e.id,
            sender: from.id,
            run: fill(4, 16),
            incarnation: s.wire.incarnation,
            time: T0 + n * 1000,
            kind: 1,
            name: named(n),
            ...over,
          },
          { files: [], content },
        ),
      ),
    );
    return { position, ref: { device: from.id, name: over.name ?? named(n) } satisfies Reference };
  };
  const say = (content = "{}", over: Partial<MessageHeader> = {}) =>
    put(s.alice.first, s.channel, epoch, { kind: 1, ...over }, content);
  const prompt = (content = "{}", over: Partial<MessageHeader> = {}) =>
    say(content, { kind: 2, to: s.bot.id, ...over });
  const bot = (kind: number, content = "{}", over: Partial<MessageHeader> = {}) =>
    put(s.bot, s.channel, epoch, { kind, ...over }, content);
  /** Another conversation channel of alice's, with its first epoch. */
  let nonce = 20;
  const channel = () => {
    const c = addChannel(s, fill(++nonce, 16));
    const e = c.epoch();
    return {
      id: c.id,
      say: (content = "{}", over: Partial<MessageHeader> = {}) =>
        put(s.alice.first, c.id, e, { kind: 1, ...over }, content),
    };
  };
  const inHome = (over: Partial<MessageHeader> = {}) =>
    put(s.alice.first, home.id, homeEpoch, over);
  return { s, epoch, home, say, prompt, bot, put, channel, inHome };
}
type World = ReturnType<typeof world>;

/** The app link of `w`, the `get`s left to the test: `launch` reads the first pass as stubs and answers its start set. */
function app(w: World) {
  const r = rig(w.s, {}, w.s.alice.first);
  r.answering(false);
  return {
    ...r,
    start: (now = 0) => r.connect(now, 0),
    launch: (now = 0) => r.serve(r.connect(now, 0), now),
  };
}

const EVERYWHERE = {};
const positionsOf = (list: unknown) => {
  assert.ok(Array.isArray(list), `a list, not ${String(list)}`);
  return list.map((c: { position: number }) => c.position);
};

test("the candidates are the conversation channels' messages of kinds 1, 2, 5 and 9, newest first, with the header's fields [search 3.1]", () => {
  const w = world();
  const one = w.say();
  const two = w.prompt();
  w.bot(6, "{}", { re: two.ref }); // a cut notice
  w.bot(7, "{}", { re: two.ref }); // a not-read notice
  w.bot(11, "{}", { re: two.ref }); // an edit
  w.bot(8); // a state
  const five = w.bot(5, "{}", { re: two.ref, thread: two.ref });
  const nine = w.bot(9, "{}", { re: two.ref, thread: two.ref });
  w.inHome({ kind: 1 }); // a message of the person's space
  const a = app(w);
  a.launch();
  const list = a.link.searchCandidates(EVERYWHERE, {}, 1);
  assert.deepEqual(positionsOf(list), [nine.position, five.position, two.position, one.position]);
  const first = Array.isArray(list) ? list[0] : undefined;
  assert.deepEqual(first, {
    position: nine.position,
    channel: w.s.channel,
    thread: two.ref,
    sender: w.s.bot.id,
    time: T0 + 8 * 1000, // the eighth message put
    kind: 9,
    name: nine.ref.name,
  });
  const last = Array.isArray(list) ? list.at(-1) : undefined;
  assert.equal("thread" in (last ?? {}), false, "a message of no thread names none");
});

test("a kind 4 part is a candidate unless a kind 5 stub is the answer its re names; a part's re names its kind 5 as the relay's provider writes it, and a stopped turn's parts are candidates [search 3.1, O3]", () => {
  const w = world();
  const done = w.prompt();
  const stopped = w.prompt();
  // As `provider.ts` writes them: a part's `re` is the bot and the answer's name, which `answerName` derives from the prompt, and the kind 5 closing the answer has that name.
  const answerOf = (p: Reference) => answerName(platform, p);
  const part = (p: Reference, text: string) =>
    w.bot(4, JSON.stringify({ markdown: text }), {
      re: { device: w.s.bot.id, name: answerOf(p) },
      thread: p,
    });
  const closed = [part(done.ref, "one "), part(done.ref, "two")];
  const answer = w.bot(5, "{}", { name: answerOf(done.ref), re: done.ref, thread: done.ref });
  assert.deepEqual(answer.ref.name, answerOf(done.ref), "the kind 5's name is the answer's name");
  const open = [part(stopped.ref, "cut "), part(stopped.ref, "short")];
  const a = app(w);
  a.launch();
  assert.deepEqual(
    positionsOf(a.link.searchCandidates(EVERYWHERE, {}, 1)),
    [...open.map((p) => p.position).reverse(), answer.position, stopped.position, done.position],
    "the parts of the closed answer are skipped, the stopped turn's are kept",
  );
  assert.equal(
    closed.every((p) => p.position < answer.position),
    true,
  );
});

test("a kind 5 closes only the answer whose name a part's re names: one of another name leaves the part a candidate [search 3.1]", () => {
  const w = world();
  const p = w.prompt();
  const re = { device: w.s.bot.id, name: answerName(platform, p.ref) };
  const part = w.bot(4, JSON.stringify({ markdown: "a" }), { re, thread: p.ref });
  w.bot(5, "{}", { name: fill(99, 16), re: p.ref }); // the answer of another name
  const a = app(w);
  a.launch();
  assert.equal(
    positionsOf(a.link.searchCandidates(EVERYWHERE, {}, 1)).includes(part.position),
    true,
  );
});

test("the thread scope is the members of the root as membersOf counts them: the root, what names it as thread and the notices that name it by re [search 3.1]", () => {
  const w = world();
  const root = w.prompt();
  w.say(); // another thread's, none
  const other = w.prompt();
  const reply = w.say("{}", { thread: root.ref });
  const notice = w.bot(5, "{}", { re: root.ref }); // a notice names the root by re alone
  const elsewhere = w.bot(5, "{}", { re: other.ref, thread: other.ref });
  w.bot(6, "{}", { re: root.ref }); // a member that is no candidate
  const a = app(w);
  a.launch();
  const list = a.link.searchCandidates({ channel: w.s.channel, root: root.ref }, {}, 1);
  assert.deepEqual(positionsOf(list), [notice.position, reply.position, root.position]);
  assert.equal(positionsOf(list).includes(elsewhere.position), false);
});

test("the channel scope keeps to that channel; everywhere takes every conversation channel, never the space or the Panels channel [search 3.1]", () => {
  const w = world();
  const here = w.say();
  const there = w.channel();
  const away = there.say();
  const panels = w.channel();
  const hidden = panels.say();
  const a = app(w);
  a.launch();
  assert.deepEqual(positionsOf(a.link.searchCandidates({ channel: w.s.channel }, {}, 1)), [
    here.position,
  ]);
  assert.deepEqual(positionsOf(a.link.searchCandidates({ channel: there.id }, {}, 1)), [
    away.position,
  ]);
  assert.deepEqual(positionsOf(a.link.searchCandidates(EVERYWHERE, {}, 1)), [
    hidden.position,
    away.position,
    here.position,
  ]);
  const set = a.link.arrange({ type: "panels", channel: toHex(panels.id) }, 2);
  assert.ok(typeof set === "object", `the Panels channel is set, not ${String(set)}`);
  a.settle(set.effects, 2);
  assert.deepEqual(
    positionsOf(a.link.searchCandidates(EVERYWHERE, {}, 3)),
    [away.position, here.position],
    "the Panels channel's messages are no candidates",
  );
  assert.equal(a.link.searchCandidates({ channel: panels.id }, {}, 3), "bad-input");
  assert.equal(a.link.searchCandidates({ channel: w.home.id }, {}, 3), "bad-input");
});

test("the From filter keeps the senders it names, the Date filter the messages at or after its bound [search 3.1]", () => {
  const w = world();
  const mine = w.say();
  const bots = w.bot(1);
  const late = w.say();
  const a = app(w);
  a.launch();
  assert.deepEqual(positionsOf(a.link.searchCandidates(EVERYWHERE, { from: [w.s.bot.id] }, 1)), [
    bots.position,
  ]);
  assert.deepEqual(
    positionsOf(a.link.searchCandidates(EVERYWHERE, { from: [w.s.alice.first.id] }, 1)),
    [late.position, mine.position],
  );
  assert.deepEqual(
    positionsOf(a.link.searchCandidates(EVERYWHERE, { from: [w.s.bot.id, w.s.alice.first.id] }, 1)),
    [late.position, bots.position, mine.position],
  );
  assert.deepEqual(
    positionsOf(a.link.searchCandidates(EVERYWHERE, { since: T0 + 2 * 1000 }, 1)),
    [late.position, bots.position],
    "the bound itself is kept",
  );
  assert.deepEqual(
    positionsOf(a.link.searchCandidates(EVERYWHERE, { since: T0 + 3 * 1000 + 1 }, 1)),
    [],
  );
  assert.deepEqual(
    positionsOf(
      a.link.searchCandidates(EVERYWHERE, { from: [w.s.bot.id], since: T0 + 3 * 1000 }, 1),
    ),
    [],
    "both filters hold together",
  );
  assert.deepEqual(
    positionsOf(a.link.searchCandidates(EVERYWHERE, { from: [] }, 1)),
    [late.position, bots.position, mine.position],
    "no sender named is no filter",
  );
});

test("candidates are refused before loaded and for a channel nobody read, the space and a thread the channel holds none of [search 4.1]", () => {
  const w = world();
  const p = w.prompt();
  const a = app(w);
  const first = a.start();
  assert.equal(a.link.searchCandidates(EVERYWHERE, {}, 1), "not-ready");
  a.serve(first);
  assert.deepEqual(positionsOf(a.link.searchCandidates(EVERYWHERE, {}, 2)), [p.position]);
  assert.equal(a.link.searchCandidates({ channel: fill(1) }, {}, 2), "bad-input");
  assert.equal(a.link.searchCandidates({ channel: w.home.id }, {}, 2), "bad-input");
  assert.equal(
    a.link.searchCandidates(
      { channel: w.s.channel, root: { device: fill(2), name: fill(3) } },
      {},
      2,
    ),
    "bad-input",
  );
  assert.equal(
    a.link.searchCandidates({ root: p.ref }, {}, 2),
    "bad-input",
    "a root needs its channel",
  );
});

// ---- the batches (search design 3.2, 3.5) ----

type App = ReturnType<typeof app>;
const text = (markdown: string) => JSON.stringify({ say: "say", markdown });
/** The frames the relay answers `g` with: each position whole, then `code`; `only` leaves the others unanswered. */
const answer = (
  w: World,
  g: Sent<"get">,
  code: Sent<"result">["code"] = 0,
  only: number[] = asked(g),
): Frame[] => [
  ...only.map((p) => w.s.wire.got(g.request, p)),
  { type: "result", request: g.request, code },
];
/** Opens `positions` as `run` on `a` and returns the effects the call settled to. */
const open = (a: App, run: number, positions: number[], now: number): AppEffect[] => {
  const r = a.link.searchOpen(run, positions, now);
  assert.ok(typeof r === "object", `the batch is taken, not ${String(r)}`);
  return a.settle(r.effects, now);
};
const only = (fx: AppEffect[]): Sent<"get"> => {
  const [g, ...more] = gets(fx);
  assert.ok(g && !more.length, "one get");
  return g;
};
const at = (fx: AppEffect[], f: (e: AppEffect) => boolean) => fx.findIndex(f);
const isFound = (e: AppEffect) => e.do === "found";

test("a batch is asked ascending whatever order it is given; each message the relay gives comes out at once as found, then the batch's end; no screen is told [search 3.2, 4.1]", () => {
  const w = world();
  const [x, y, z] = [
    w.say(text("one")),
    w.prompt(text("two")),
    w.bot(5, text("three"), { re: { device: w.s.alice.first.id, name: named(2) } }),
  ];
  const a = app(w);
  a.launch();
  const sent = open(a, 7, [z.position, x.position, y.position, x.position], 1);
  const g = only(sent);
  assert.deepEqual(asked(g), [x.position, y.position, z.position], "ascending, each once");
  assert.equal(founds(sent).length, 0, "nothing before the relay answers");
  const first = a.give([w.s.wire.got(g.request, x.position)], 2);
  assert.deepEqual(founds(first), [
    { do: "found", run: 7, position: x.position, text: text("one") },
  ]);
  const rest = a.give(answer(w, g, 0, [y.position, z.position]), 3);
  assert.deepEqual(founds(rest), [
    { do: "found", run: 7, position: y.position, text: text("two") },
    { do: "found", run: 7, position: z.position, text: text("three") },
    { do: "found", run: 7, done: true },
  ]);
  assert.equal(views(first).length + views(rest).length, 0, "the screens are told nothing");
  assert.equal(
    rest.some((e) => e.do === "answer"),
    false,
    "the answer is the search's own",
  );
});

test("a message under a key the device lacks is found as no-key, one that does not open under its key as unopened, one a check drops as nothing [search 3.2]", () => {
  const w = world();
  const fine = w.say(text("fine"));
  const unopened = w.put(
    w.s.alice.first,
    w.s.channel,
    { id: w.epoch.id, key: fill(77, 32) },
    {},
    text("x"),
  );
  const covered = w.say(text("covered"));
  const forged = w.say(text("forged"));
  w.s.wire.put(
    6,
    signedBy(
      w.s.alice.first,
      encodeDeletion({
        channel: w.s.channel,
        signerPerson: w.s.alice.id,
        signer: w.s.alice.first.id,
        name: fill(50, 16),
        scope: "messages",
        targets: [covered.ref],
      }),
    ),
  );
  // A second epoch whose seals hold another key than the epoch's own: this device cannot open its messages.
  const wrong = platform.random(32);
  const sealed = recipientsOf(platform, w.s.log).map((x) => {
    const r = sealEpochKey(platform, w.s.channel, undefined, x.id, x.receiving, wrong);
    assert.ok(r.ok);
    return r.value;
  });
  const late = w.s.epoch({ seals: sealed });
  const nokey = w.put(w.s.alice.first, w.s.channel, late, {}, text("late"));
  const a = app(w);
  a.launch();
  const sent = open(
    a,
    1,
    [fine.position, unopened.position, covered.position, forged.position, nokey.position],
    1,
  );
  const g = only(sent);
  const frames = answer(w, g).map((f) =>
    f.type === "got" && f.position === forged.position ? { ...f, sig: fill(1, 64) } : f,
  );
  const fx = a.give(frames, 2);
  assert.deepEqual(founds(fx), [
    { do: "found", run: 1, position: fine.position, text: text("fine") },
    { do: "found", run: 1, position: unopened.position, unread: "unopened" },
    { do: "found", run: 1, position: nokey.position, unread: "no-key" },
    { do: "found", run: 1, done: true },
  ]);
  assert.equal(has(fx, "channel-fault"), false, "a dropped message faults nothing");
  assert.equal(views(fx).length, 0);
});

const has = (fx: AppEffect[], d: AppEffect["do"]) => fx.some((e) => e.do === d);

test("a page and a search asking one position are told apart by request: the page delivers it to the screens once, the search finds it, in either order [search 3.2, ledger row 1]", () => {
  for (const searchFirst of [true, false]) {
    const w = world();
    const m = w.say(text("both"));
    const a = app(w);
    a.launch();
    const page = a.link.page(w.s.channel, 1);
    assert.ok(typeof page === "object");
    const pageFx = a.settle(page.effects, 1);
    const searchFx = open(a, 3, [m.position], 2);
    assert.deepEqual(asked(only(pageFx)), [m.position]);
    assert.deepEqual(asked(only(searchFx)), [m.position], "the same position, a get of its own");
    const order = searchFirst ? [searchFx, pageFx] : [pageFx, searchFx];
    const out = order.flatMap((fx) => a.give(answer(w, only(fx)), 4));
    assert.deepEqual(
      founds(out),
      [
        { do: "found", run: 3, position: m.position, text: text("both") },
        { do: "found", run: 3, done: true },
      ],
      "the search hears its own answer",
    );
    assert.deepEqual(
      views(out).map((v) => [v.position, v.text]),
      [[m.position, text("both")]],
      "the screens are told the message once, by the page",
    );
    assert.equal(out.filter((e) => e.do === "page").length, 1);
  }
});

test("a stopped run's get stays a discarding sink: its answers reach neither the search nor the screens, and the screens' own page still delivers the position [search 3.2, ledger row 1]", () => {
  const w = world();
  const m = w.say(text("late"));
  const a = app(w);
  a.launch();
  const g = only(open(a, 1, [m.position], 1));
  assert.equal(a.link.searchStop(1), undefined);
  const out = a.give(answer(w, g), 2);
  assert.deepEqual([founds(out), views(out)], [[], []], "a late answer is discarded");
  assert.equal(has(out, "answer"), false);
  const page = a.link.page(w.s.channel, 3);
  assert.ok(typeof page === "object");
  const done = a.serve(a.settle(page.effects, 3), 3);
  assert.deepEqual(
    views(done).map((v) => v.position),
    [m.position],
    "nothing was held for the screens by the stopped run",
  );
});

test("a new run stops the old one: its late answer is discarded and the new run's batch is asked once that answer is in [search 3.5]", () => {
  const w = world();
  const [x, y] = [w.say(text("x")), w.say(text("y"))];
  const a = app(w);
  a.launch();
  const old = only(open(a, 1, [x.position], 1));
  assert.deepEqual(gets(open(a, 2, [y.position], 2)), [], "the old run's get is still in flight");
  const freed = a.give(answer(w, old), 3);
  assert.deepEqual(founds(freed), []);
  const next = only(freed);
  assert.notEqual(old.request, next.request);
  assert.deepEqual(asked(next), [y.position]);
  assert.deepEqual(founds(a.give(answer(w, next), 4)), [
    { do: "found", run: 2, position: y.position, text: text("y") },
    { do: "found", run: 2, done: true },
  ]);
  assert.equal(a.link.searchStop(1), undefined, "a run that is not the current one is no stop");
});

test("a deletion pushed between two gots of a batch reaches the screens after the found of the message it covers, and before the next found [search 3.2, ledger row 2]", () => {
  const w = world();
  const [x, y] = [w.say(text("covered")), w.say(text("kept"))];
  const a = app(w);
  a.launch();
  const g = only(open(a, 1, [x.position, y.position], 1));
  const from = w.s.wire.items.length;
  w.s.wire.put(
    6,
    signedBy(
      w.s.alice.first,
      encodeDeletion({
        channel: w.s.channel,
        signerPerson: w.s.alice.id,
        signer: w.s.alice.first.id,
        name: fill(51, 16),
        scope: "messages",
        targets: [x.ref],
      }),
    ),
  );
  const fx = a.give(
    [
      w.s.wire.got(g.request, x.position),
      ...w.s.wire.push(from),
      w.s.wire.got(g.request, y.position),
      { type: "result", request: g.request, code: 0 },
    ],
    2,
  );
  const [one, deletion, two, end] = [
    at(fx, (e) => isFound(e) && (e as Found & { position?: number }).position === x.position),
    at(fx, (e) => e.do === "deliver" && e.out.do === "deletion"),
    at(fx, (e) => isFound(e) && (e as Found & { position?: number }).position === y.position),
    at(fx, (e) => isFound(e) && "done" in e),
  ];
  assert.ok(
    one >= 0 && deletion > one && two > deletion && end > two,
    `${one} ${deletion} ${two} ${end}`,
  );
});

test("a connection lost mid-batch asks the unheard positions again under a new request at the next rest; what was heard is not asked or told twice [search 3.2, C1, C14]", () => {
  const w = world();
  const [x, y, z] = [w.say(text("x")), w.say(text("y")), w.say(text("z"))];
  const a = app(w);
  a.launch();
  const g = only(open(a, 1, [x.position, y.position, z.position], 1));
  const heard = a.give([w.s.wire.got(g.request, x.position)], 2);
  assert.equal(founds(heard).length, 1);
  const lost = a.drop(3);
  assert.equal(founds(lost).length, 0, "the batch is not over");
  assert.equal(has(lost, "answer"), false);
  const again = a.connect(60_000, w.s.wire.items.length);
  const g2 = only(again);
  assert.notEqual(g2.request, g.request);
  assert.deepEqual(asked(g2), [y.position, z.position], "the unheard, ascending");
  const out = a.give(answer(w, g2), 60_001);
  assert.deepEqual(founds(out), [
    { do: "found", run: 1, position: y.position, text: text("y") },
    { do: "found", run: 1, position: z.position, text: text("z") },
    { do: "found", run: 1, done: true },
  ]);
  const next = a.link.searchOpen(1, [x.position], 60_002);
  assert.ok(typeof next === "object", "the batch is over: the next one is taken");
});

test("a connection lost with every position heard ends the batch [search 3.2]", () => {
  const w = world();
  const x = w.say(text("x"));
  const a = app(w);
  a.launch();
  const g = only(open(a, 1, [x.position], 1));
  const heard = a.give([w.s.wire.got(g.request, x.position)], 2);
  assert.equal(founds(heard).length, 1);
  assert.deepEqual(founds(a.drop(3)), [{ do: "found", run: 1, done: true }]);
  assert.deepEqual(gets(a.connect(60_000, w.s.wire.items.length)), [], "nothing is asked again");
});

test("a refusal ends the batch with its unheard positions counted as unsearched, none asked again [search 3.2]", () => {
  const w = world();
  const [x, y, z] = [w.say(text("x")), w.say(text("y")), w.say(text("z"))];
  const a = app(w);
  a.launch();
  const g = only(open(a, 1, [x.position, y.position, z.position], 1));
  const out = a.give(answer(w, g, 1, [x.position]), 2);
  assert.deepEqual(founds(out), [
    { do: "found", run: 1, position: x.position, text: text("x") },
    { do: "found", run: 1, done: true, unsearched: 2 },
  ]);
  a.drop(3);
  assert.deepEqual(gets(a.connect(60_000, w.s.wire.items.length)), []);
});

test("a changed incarnation drops the waiting ask and the run and tells found stopped; a late answer of the run is not heard, and a new run is taken afterwards [search 3.2, C5]", () => {
  const w = world();
  const [x, y] = [w.say(text("x")), w.say(text("y"))];
  const a = app(w);
  a.launch();
  const none = a.drop(1);
  w.s.wire.incarnation = fill(8, 16);
  const quiet = a.connect(60_000, 0, a.stubs);
  assert.equal(founds(none).length + founds(quiet).length, 0, "no run, nothing stopped");
  a.serve(quiet, 60_000);
  const g = only(open(a, 1, [x.position, y.position], 60_001));
  a.give([w.s.wire.got(g.request, x.position)], 60_002);
  a.drop(60_003);
  w.s.wire.incarnation = fill(9, 16);
  const fx = a.connect(120_000, 0, a.stubs);
  assert.deepEqual(founds(fx), [{ do: "found", run: 1, stopped: true }]);
  assert.deepEqual(
    gets(fx).filter((f) => asked(f).includes(y.position)),
    [],
    "the waiting ask is not asked again",
  );
  a.serve(fx, 120_000);
  assert.equal(a.link.searchStop(1), undefined);
  assert.equal(
    a.link.searchOpen(1, [y.position], 120_000),
    "bad-input",
    "the run the restart stopped does not come back",
  );
  const again = open(a, 2, [y.position], 120_001);
  const out = a.give(answer(w, only(again)), 120_002);
  assert.deepEqual(founds(out), [
    { do: "found", run: 2, position: y.position, text: text("y") },
    { do: "found", run: 2, done: true },
  ]);
});

test("a batch the link cannot take is refused: before loaded, empty, over 256, a position that is no stub, and a second while one is outstanding [search 4.1]", () => {
  const w = world();
  w.prompt(); // an open thread: the start set asks it, so the link is not loaded until that get is answered
  const texts = Array.from({ length: 300 }, (_, i) => w.say(text(`t${i}`)));
  const a = app(w);
  const first = a.start();
  assert.equal(a.link.searchOpen(1, [texts[0]?.position ?? 0], 1), "not-ready");
  a.serve(first);
  assert.equal(a.link.searchOpen(1, [], 2), "bad-input");
  assert.equal(
    a.link.searchOpen(
      1,
      texts.slice(0, 257).map((t) => t.position),
      2,
    ),
    "bad-input",
  );
  assert.equal(a.link.searchOpen(1, [w.s.wire.items.length + 5], 2), "bad-input");
  assert.equal(a.link.searchOpen(1, [texts[0]?.position ?? 0, -1], 2), "bad-input");
  const sent = open(
    a,
    1,
    texts.slice(0, 256).map((t) => t.position),
    3,
  );
  assert.equal(asked(only(sent)).length, 256, "256 is the limit");
  assert.equal(a.link.searchOpen(1, [texts[256]?.position ?? 0], 4), "busy");
});

test("a batch with a position of the space or of the Panels channel is refused, as the candidates do not list them [search 3.1, 4.1]", () => {
  const w = world();
  const here = w.say(text("here"));
  const space = w.inHome({ kind: 1 });
  const panels = w.channel();
  const hidden = panels.say(text("hidden"));
  const a = app(w);
  a.launch();
  assert.equal(a.link.searchOpen(1, [space.position], 1), "bad-input", "the space");
  assert.equal(a.link.searchOpen(1, [here.position, space.position], 1), "bad-input");
  const set = a.link.arrange({ type: "panels", channel: toHex(panels.id) }, 2);
  assert.ok(typeof set === "object", `the Panels channel is set, not ${String(set)}`);
  a.settle(set.effects, 2);
  assert.equal(a.link.searchOpen(1, [hidden.position], 3), "bad-input", "the Panels channel");
  assert.deepEqual(asked(only(open(a, 1, [here.position], 4))), [here.position]);
});

test("a run number not greater than the last seen is refused, so a run stopped cannot come back [search 4.3]", () => {
  const w = world();
  const [x, y] = [w.say(text("x")), w.say(text("y"))];
  const a = app(w);
  a.launch();
  assert.equal(a.link.searchOpen(5, [x.position], 1) !== "bad-input", true);
  assert.equal(
    a.link.searchOpen(5, [x.position], 2),
    "busy",
    "the run itself, while its batch is outstanding",
  );
  assert.equal(a.link.searchOpen(4, [y.position], 3), "bad-input", "an older run");
  assert.equal(a.link.searchOpen(6, [y.position], 4) !== "bad-input", true);
  assert.equal(
    a.link.searchOpen(5, [y.position], 5),
    "bad-input",
    "a run replaced is not taken again",
  );
  assert.equal(a.link.searchOpen(6, [y.position], 6), "busy");
  assert.equal(a.link.searchStop(6), undefined);
  assert.equal(
    a.link.searchOpen(6, [y.position], 7),
    "bad-input",
    "the run stopped is not taken again",
  );
  assert.equal(a.link.searchOpen(7, [y.position], 8) !== "bad-input", true);
});

// ---- beside the pages (search design 3.5) ----

/** `n` more channels with three texts each, and the app launched on them. */
function crowded(n: number) {
  const w = world();
  w.say(text("here"));
  const more = Array.from({ length: n }, () => {
    const c = w.channel();
    const list = [c.say(text("a")), c.say(text("b")), c.say(text("c"))];
    return { id: c.id, list };
  });
  const a = app(w);
  a.launch();
  const page = (channel: Bytes, now: number) => {
    const r = a.link.page(channel, now);
    assert.ok(typeof r === "object");
    return a.settle(r.effects, now);
  };
  return { w, a, more, page };
}

test("a search batch is sent only when no page ask waits unsent: a page asked while the window is full goes first when a slot frees [search 3.5]", () => {
  const { w, a, more, page } = crowded(5);
  const pages = more.slice(0, 4).map((c, i) => only(page(c.id, 1 + i)));
  const target = w.s.wire.items.length - 1;
  const last = more[4]?.list[0]?.position ?? 0;
  const sent = open(a, 1, [target], 6);
  assert.deepEqual(gets(sent), [], "four page gets fill the window: the search waits");
  assert.deepEqual(gets(page(more[4]?.id ?? w.s.channel, 7)), [], "the fifth page waits too");
  const freed = a.give(answer(w, pages[0] as Sent<"get">), 8);
  assert.deepEqual(
    gets(freed).map(asked),
    [more[4]?.list.map((p) => p.position)],
    "the page ask that waited goes before the search",
  );
  assert.ok(last > 0);
  const next = a.give(answer(w, pages[1] as Sent<"get">), 9);
  assert.deepEqual(gets(next).map(asked), [[target]], "then the search goes");
});

test("a page ask waits behind one search batch at most: the search's get takes a slot of the window until its answer [search 3.5]", () => {
  const { w, a, more, page } = crowded(4);
  const searched = open(a, 1, [more[3]?.list[0]?.position ?? 0], 1);
  const search = only(searched);
  const pages = more.slice(0, 3).map((c, i) => only(page(c.id, 2 + i)));
  assert.equal(pages.length, 3);
  assert.deepEqual(gets(page(more[3]?.id ?? w.s.channel, 6)), [], "the window of four is full");
  const out = a.give(answer(w, search), 7);
  assert.deepEqual(
    gets(out).map(asked),
    [more[3]?.list.map((p) => p.position)],
    "the search's answer frees the slot for the page",
  );
});

test("runs replaced while typing leave one search get in flight at most: a page is sent behind it, and the last run's batch goes when it is answered [search 3.5]", () => {
  const { w, a, more, page } = crowded(1);
  const target = more[0]?.list[0]?.position ?? 0;
  const first = only(open(a, 1, [target], 1));
  // Three runs follow the first, none of the earlier ones answered yet: none sends while a search get is in flight.
  for (const run of [2, 3, 4]) assert.deepEqual(gets(open(a, run, [target], run)), []);
  const paged = gets(page(more[0]?.id ?? w.s.channel, 5));
  assert.equal(paged.length, 1, "the page is sent behind one search get");
  const freed = a.give(answer(w, first), 6);
  assert.deepEqual(founds(freed), [], "the stopped run's answer is discarded");
  assert.deepEqual(
    gets(freed).map(asked),
    [[target]],
    "the last run's batch goes into the freed slot",
  );
  assert.deepEqual(
    founds(a.give(answer(w, only(freed)), 7)).map((f) => f.run),
    [4, 4],
  );
});

test("a run stopped while its batch waits for the window never sends it, and the next run is taken [search 3.5]", () => {
  const { w, a, more, page } = crowded(4);
  const pages = more.map((c, i) => only(page(c.id, 1 + i)));
  const target = more[0]?.list[0]?.position ?? 0;
  assert.deepEqual(gets(open(a, 1, [target], 5)), [], "the window is full");
  assert.equal(a.link.searchStop(1), undefined);
  assert.deepEqual(
    gets(a.give(answer(w, pages[0] as Sent<"get">), 6)),
    [],
    "nothing waits for the slot",
  );
  const next = open(a, 2, [target], 7);
  assert.deepEqual(asked(only(next)), [target], "a new run is taken and sent into the free slot");
});

// ---- the reading under it (search design 3.2, ledger rows 1 and 10) ----

test("the message a got gives names the request that asked it: two gets of one position give two messages, each naming its own; a message read in a pass names none [search 3.2]", () => {
  const w = world();
  const m = w.say(text("both"));
  const light = new Reading({ ...w.s.who, light: true });
  play(light, [w.s.wire.served(), ...w.s.wire.readLight()]);
  assert.equal(light.ask(7, [m.position]).ok, true, "a page's get");
  assert.equal(
    light.ask(8, [m.position]).ok,
    true,
    "a search's get of the same position is taken too",
  );
  const [first, second] = [7, 8].map((request) =>
    play(light, [w.s.wire.got(request, m.position), { type: "result", request, code: 0 }]).filter(
      (o) => o.do === "message",
    ),
  );
  assert.deepEqual([first?.map((o) => o.request), second?.map((o) => o.request)], [[7], [8]]);
  const whole = new Reading(w.s.who);
  const read = play(whole, [w.s.wire.served(), ...w.s.wire.read()]);
  const messages = read.filter((o) => o.do === "message");
  assert.equal(messages.length > 0, true);
  assert.equal(
    messages.some((o) => "request" in o),
    false,
    "a pass names no request",
  );
});

test("a get cut by its connection is forgotten by the reading: its late got is a fault, so only a new request asks the position again [search 3.2, ledger row 10]", () => {
  const w = world();
  const [x, y] = [w.say(text("x")), w.say(text("y"))];
  const light = new Reading({ ...w.s.who, light: true });
  play(light, [w.s.wire.served(), ...w.s.wire.readLight()]);
  assert.equal(light.ask(9, [x.position, y.position]).ok, true);
  assert.deepEqual(kinds(play(light, [w.s.wire.got(9, x.position)])), ["message"]);
  light.dropped();
  play(light, [w.s.wire.served(), ...w.s.wire.readLight()]);
  assert.ok(kinds(play(light, [w.s.wire.got(9, y.position)])).includes("fault"));
});

test("searchOpen refuses a position of a spare of the person's space, which the candidates do not list (design 3.1)", () => {
  const w = world();
  const here = w.say(text("here"));
  const spare = addChannel(w.s, spaceNonce(platform, w.s.alice.id), "bot");
  const spareEpoch = spare.epoch();
  const rogue = w.put(w.s.bot, spare.id, spareEpoch, { kind: 1 }, text("spare text"));
  const a = app(w);
  a.launch();
  const listed = a.link.searchCandidates({}, {}, 1);
  assert.ok(Array.isArray(listed));
  assert.ok(
    !listed.some((c) => c.position === rogue.position),
    "the candidates do not list the spare",
  );
  const r = a.link.searchOpen(1, [rogue.position], 2);
  if (typeof r === "object") {
    const g = only(a.settle(r.effects, 2));
    const out = founds(a.give(answer(w, g), 3));
    assert.fail(`the spare's position was taken and opened: ${JSON.stringify(out)}`);
  }
  assert.equal(r, "bad-input");
  assert.deepEqual(asked(only(open(a, 2, [here.position], 4))), [here.position]);
});
