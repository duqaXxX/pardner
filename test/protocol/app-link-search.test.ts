/**
 * The message search's protocol part (local copy design 8): what a run finds in the device's copy with nothing asked of the relay, what it
 * asks for the threads the copy lacks, whole and behind the screens, and what it never tells, on real bytes and the frames of
 * `reading-world.ts`. The batches' sizes are tested on `Search` alone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { KEEP } from "../../src/protocol/app-copy.ts";
import { Search, type SearchLink } from "../../src/protocol/app-search.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import type { AppEffect, MessageView, SearchAsk } from "../../src/protocol/index.ts";
import { head } from "../../src/protocol/items.ts";
import { spaceNonce } from "../../src/protocol/member-log.ts";
import type { MessageHeader, Reference } from "../../src/protocol/messages.ts";
import { Reading } from "../../src/protocol/reading.ts";
import { recordKey, type ThreadRecord } from "../../src/protocol/thread-records.ts";
import { platform } from "../relay/support.ts";
import { fill, signedDeletion } from "../relay/world.ts";
import { stillHeld } from "../support/heap.ts";
import { NOW, next, saved } from "./app-link-copied.ts";
import { stateField } from "./app-link-world.ts";
import { addChannel, kinds, lateEpoch, play, wrongSeal } from "./reading-world.ts";
import {
  answer,
  app,
  asked,
  type Found,
  founds,
  gets,
  only,
  type Sent,
  sentFrames,
  text,
  views,
  type World,
  world,
} from "./search-world.ts";

const OLD = NOW - KEEP - 1;
const title = (words: string) => JSON.stringify({ title: words });

/** A closed thread: a prompt of alice's that says `words`, a turn of the bot's with a step and a piece, and its closing message. */
function thread(w: World, words: string, time?: number) {
  const at = time === undefined ? {} : { time };
  const root = w.prompt(text(words), at);
  const start = w.bot("started", "{}", { re: root.ref, ...at, thread: root.ref });
  const turn = { re: start.ref, thread: root.ref, ...at };
  const line = w.bot("line", JSON.stringify({ at: 0, title: `step of ${words}` }), turn);
  w.bot("line-change", "{}", { ...turn, closes: true, re: line.ref });
  w.bot("piece", JSON.stringify({ at: 0, markdown: `piece of ${words}` }), turn);
  const closing = w.bot("closing", text(`answer to ${words}`), { ...turn, closes: true });
  const state = stateField(w, w.s.alice.first, root.ref, "done", time);
  const last = w.s.wire.items.length;
  const all = Array.from({ length: last - root.position }, (_, i) => root.position + i);
  return {
    ...root,
    line,
    closing,
    state,
    all,
    found: [root, line, closing].map((m) => m.position),
  };
}

type Link = ReturnType<typeof app>;
const EVERYWHERE: SearchAsk = { scope: {}, older: false };

/** Asks the next batch of `run` on `a`: what the call did. */
function ask(a: Link, run: number, over: Partial<SearchAsk> = {}, now = 1): AppEffect[] {
  const r = a.link.searchOpen(run, { ...EVERYWHERE, ...over }, now);
  assert.ok(typeof r === "object", `the batch is taken, not ${String(r)}`);
  return a.settle(r.effects, now);
}
/** The one batch told in `fx`. */
function batch(fx: AppEffect[]): Found {
  const [found, ...more] = founds(fx);
  assert.ok(found && !more.length, "one batch");
  return found;
}
const at = (views: readonly MessageView[]) => views.map((v) => v.position);
/** What a run finds to its end, the relay answering every `get`. */
function all(a: Link, run: number, over: Partial<SearchAsk> = {}): number[] {
  const out: number[] = [];
  for (let n = 0; n < 50; n++) {
    const found = batch(a.serve(ask(a, run, { older: true, ...over }), 1));
    out.push(...at(found.views));
    if (!found.left) return out.sort((a, b) => b - a);
  }
  return assert.fail("the run has no end");
}
const newestFirst = (...lists: number[][]) => lists.flat().sort((a, b) => b - a);

// ---- the copy (design 8, point 1) ----

test("with no relay a run finds the texts and the titles of the steps the copy holds, thread by thread and the newest first, and no piece", () => {
  const w = world();
  const closed = thread(w, "one");
  const plain = w.say(text("two"));
  const a = next(w, saved(w));
  a.offline();
  const fx = ask(a, 1);
  const found = batch(fx);
  assert.deepEqual(at(found.views), [plain.position, ...closed.found]);
  assert.deepEqual(
    found.views.map((v) => v.text),
    [text("two"), text("one"), '{"at":0,"title":"step of one"}', text("answer to one")],
  );
  assert.deepEqual(gets(fx), []);
  assert.deepEqual(views(fx), [], "the screens are told nothing");
  const { searched, total, unsearched, unreadable, left } = found;
  const items = closed.all.length + 1;
  assert.deepEqual(
    [searched, total, unsearched, unreadable, left],
    [items, items, 0, 0, undefined],
  );
});

test("a run of the copy alone stops before the threads the relay alone has, asks nothing, and says that they are left", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const kept = thread(w, "kept");
  const a = next(w, saved(w));
  a.serve(a.online());
  for (const _ of [1, 2]) {
    const fx = ask(a, 1);
    assert.deepEqual(gets(fx), []);
    const { left, searched, total } = batch(fx);
    assert.deepEqual(
      [left, searched, total],
      ["older", kept.all.length, kept.all.length + old.all.length],
    );
  }
  assert.equal(at(batch(ask(a, 2)).views).includes(old.position), false);
});

test("a thread the copy should hold and lacks is the relay's to give, as an older one [local copy design 5]", () => {
  const w = world();
  const lost = thread(w, "lost");
  const d = saved(w);
  for (const name of d.disk.threads()) d.disk.files.delete(name);
  const a = next(w, d);
  a.offline();
  const found = batch(ask(a, 1));
  assert.deepEqual([at(found.views), found.left], [[], "older"]);
  const b = next(w, d);
  b.serve(b.online());
  assert.deepEqual(
    at(batch(ask(b, 1)).views),
    lost.found,
    "the launch had it fetched for the copy",
  );
});

// ---- the older threads (design 8, point 2) ----

test("a run that goes on asks the older threads whole, steps too, tells their texts once all of them came, and the screens nothing", () => {
  const w = world();
  const older = [thread(w, "first", OLD), thread(w, "second", OLD)];
  const kept = thread(w, "kept");
  const a = next(w, saved(w));
  a.serve(a.online());
  const floor = a.link.floor(w.s.channel);
  assert.deepEqual(at(batch(ask(a, 1, { older: true })).views), kept.found);
  const fx = ask(a, 1, { older: true });
  assert.deepEqual(
    asked(only(fx)),
    older.flatMap((t) => t.all),
  );
  assert.deepEqual(founds(fx), [], "nothing before the relay answers");
  const then = a.give(answer(w, only(fx)), 2);
  const found = batch(then);
  assert.deepEqual(at(found.views), [...(older[1]?.found ?? []), ...(older[0]?.found ?? [])]);
  assert.deepEqual([found.searched, found.left], [found.total, undefined]);
  assert.deepEqual(views(then), []);
  assert.equal(a.link.floor(w.s.channel), floor, "the pages bring them as before");
});

test("with no copy every thread is the relay's: a run that does not go on finds none, and one that does finds all [local copy design 8]", () => {
  const w = world();
  const t = thread(w, "one");
  const a = app(w);
  a.launch();
  const found = batch(ask(a, 1));
  assert.deepEqual([at(found.views), found.left], [[], "older"]);
  assert.deepEqual(all(a, 1), newestFirst(t.found));
});

test("with no connection the older threads wait for one, and a connection lost midway asks them again", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const a = next(w, saved(w));
  const start = a.offline();
  ask(a, 1);
  assert.deepEqual(ask(a, 1, { older: true }), [], "it waits");
  assert.equal(a.link.searchOpen(1, { ...EVERYWHERE, older: true }, 1), "busy");
  const dial = start.find((e) => e.do === "dial");
  assert.ok(dial?.do === "dial");
  a.settle(a.link.closed(dial.conn, 1), 1);
  const from = w.s.wire.items.length;
  const first = only(a.connect(60_000, from));
  assert.deepEqual(asked(first), old.all);
  a.give([w.s.wire.got(first.request, old.position)], 60_001);
  assert.deepEqual(founds(a.drop(60_002)), []);
  const again = only(a.connect(120_000, from));
  assert.deepEqual(asked(again), old.all);
  assert.deepEqual(at(batch(a.give(answer(w, again), 120_001)).views), old.found);
});

test("the texts of older threads are kept from run to run until the search closes, and a thread that gained a message is asked again", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const a = next(w, saved(w));
  a.serve(a.online());
  assert.deepEqual(all(a, 1), newestFirst(old.found));
  ask(a, 2);
  const held = ask(a, 2, { older: true });
  assert.deepEqual(gets(held), []);
  assert.deepEqual(at(batch(held).views), old.found);
  a.link.searchStop(1);
  ask(a, 3);
  assert.deepEqual(gets(ask(a, 3, { older: true })), [], "the run that stopped was not the last");
  a.link.searchStop(3);
  ask(a, 4);
  assert.deepEqual(asked(only(ask(a, 4, { older: true }))), old.all);
});

test("a run of a scope that is gone ends the run before it, which would have no one left to stop it", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const a = next(w, saved(w));
  a.serve(a.online());
  assert.deepEqual(all(a, 1), newestFirst(old.found));
  const gone = { scope: { channel: fill(1) }, older: false };
  assert.equal(a.link.searchOpen(2, gone, 2), "bad-input");
  ask(a, 3);
  assert.deepEqual(asked(only(ask(a, 3, { older: true }))), old.all, "its texts went with it");
});

test("a run asks no thread whose messages are all before its time, and keeps of the others what is at it or after", () => {
  const w = world();
  const old = thread(w, "old", OLD - 1);
  const late = thread(w, "late", OLD);
  const kept = w.say(text("kept"));
  const a = next(w, saved(w));
  a.serve(a.online());
  ask(a, 1, { since: OLD });
  assert.deepEqual(asked(only(ask(a, 1, { older: true }))), late.all);
  ask(a, 2, { since: OLD + 1 });
  const none = ask(a, 2, { older: true });
  assert.deepEqual(gets(none), []);
  const { left, searched, total } = batch(none);
  assert.deepEqual([left, searched], [undefined, total]);
  assert.ok(old.position < kept.position);
});

test("a thread is asked for the newest of all its messages, whichever it is: a step's line, or a reply read before one written earlier", () => {
  const copied = (w: World) => {
    const a = next(w, saved(w));
    a.serve(a.online());
    return a;
  };
  const bare = (w: World) => {
    const a = app(w);
    a.launch();
    return a;
  };
  const found = (write: (w: World) => { position: number }, launch: (w: World) => Link) => {
    const w = world();
    const { position } = write(w);
    const a = launch(w);
    assert.deepEqual(all(a, 1, { since: OLD }), [position]);
    assert.deepEqual(all(a, 2, { since: OLD + 1 }), []);
    ask(a, 3, { since: OLD + 1 });
    assert.deepEqual(gets(ask(a, 3, { since: OLD + 1, older: true })), []);
  };
  const before = { time: OLD - 2 };
  /** A turn whose step alone is at `OLD`, and whether it is over. */
  const step = (over: boolean) => (w: World) => {
    const root = w.prompt(text("root"), before);
    const start = w.bot("started", "{}", { re: root.ref, thread: root.ref, ...before });
    const turn = { re: start.ref, thread: root.ref };
    const line = w.bot("line", title("step"), { ...turn, time: OLD });
    if (over) w.bot("closing", text("answer"), { ...turn, ...before, closes: true });
    if (over) stateField(w, w.s.alice.first, root.ref, "done", OLD - 2);
    return line;
  };
  found(step(true), bare);
  found(step(true), copied);
  found(step(false), bare);
  const late = (w: World) => {
    const root = w.prompt(text("root"), before);
    const reply = w.say(text("reply"), { thread: root.ref, time: OLD });
    w.say(text("written earlier, sent later"), { thread: root.ref, ...before });
    w.bot("not-run", "{}", { re: root.ref, thread: root.ref, ...before });
    stateField(w, w.s.alice.first, root.ref, "done", OLD - 2);
    return reply;
  };
  found(late, bare);
  found(late, copied);
});

test("a thread that a page and a search ask is asked once, and both have it, whoever came first", () => {
  for (const searchFirst of [true, false]) {
    const w = world();
    const old = thread(w, "old", OLD);
    const a = next(w, saved(w));
    a.serve(a.online());
    ask(a, 1);
    const page = () => {
      const r = a.link.page(w.s.channel, 2);
      assert.ok(typeof r === "object");
      return a.settle(r.effects, 2);
    };
    const search = () => ask(a, 1, { older: true });
    const fx = searchFirst ? [...search(), ...page()] : [...page(), ...search()];
    assert.deepEqual(asked(only(fx)), old.all);
    const then = a.give(answer(w, only(fx)), 3);
    assert.deepEqual(at(batch(then).views), old.found);
    assert.deepEqual(at(views(then)), old.all);
    assert.equal(then.filter((e) => e.do === "page").length, 1);
  }
});

test("a message that comes live of a thread a search is fetching shows that thread, and the search still has it", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const a = next(w, saved(w));
  a.serve(a.online());
  ask(a, 1);
  const g = only(ask(a, 1, { older: true }));
  const from = w.s.wire.items.length;
  const reply = w.say(text("new"), { thread: old.ref });
  const live = a.push(from);
  const then = [...live, ...a.serve(a.give(answer(w, g), 2), 2)];
  assert.deepEqual(at(views(then)), [...old.all, reply.position]);
  assert.deepEqual(at(batch(then).views), old.found);
});

test("pages are asked before what a search waits for, and a search before the rest of the background [thread state 8]", () => {
  const w = world();
  // Each of these is a `get` of its own: five open threads, which the start asks in the background, and an old one.
  const long = (words: string, done: boolean) => {
    const root = w.prompt(text(words));
    for (let i = 0; i < 260; i++) w.say("{}", { thread: root.ref });
    w.bot("not-run", "{}", { re: root.ref, thread: root.ref });
    if (done) stateField(w, w.s.alice.first, root.ref, "done");
    return root;
  };
  const closed = long("closed", true);
  const other = w.channel();
  const plain = other.say(text("plain"));
  for (let i = 0; i < 5; i++) long(`open ${i}`, false);
  const a = app(w);
  const flying = gets(a.start());
  const answered = () => gets(a.give(answer(w, flying.shift() as Sent<"get">), 0));
  while (!a.link.loaded || !flying.every((g) => asked(g).length === 256))
    flying.push(...answered());
  assert.equal(flying.length, 4, "the window is full");
  ask(a, 1, { scope: { channel: w.s.channel, root: closed.ref } });
  assert.deepEqual(gets(ask(a, 1, { older: true })), []);
  const r = a.link.page(other.id, 1);
  assert.ok(typeof r === "object");
  assert.deepEqual(gets(a.settle(r.effects, 1)), []);
  const freed = () => only(a.give(answer(w, flying.shift() as Sent<"get">), 2));
  assert.deepEqual(asked(freed()), [plain.position], "the page");
  assert.equal(asked(freed())[0], closed.position, "then the search");
});

test("a reply that comes while a search fetches its thread is found by the next run, with no copy too", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const a = app(w);
  a.launch();
  ask(a, 1);
  const g = only(ask(a, 1, { older: true }));
  const from = w.s.wire.items.length;
  const reply = w.say(text("new"), { thread: old.ref });
  const live = a.give(w.s.wire.push(from), 1);
  a.serve([...live, ...a.give(answer(w, g), 2)], 2);
  assert.deepEqual(all(a, 2), newestFirst([reply.position], old.found));
  ask(a, 3);
  assert.deepEqual(gets(ask(a, 3, { older: true })), [], "then the thread's texts are all held");
});

test("a message whose key comes after a search fetched its thread is found by the next run, and one that does not open is not asked again", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const closed: Partial<MessageHeader> = { thread: old.ref, time: OLD };
  w.put(w.s.alice.first, w.s.channel, { id: w.epoch.id, key: fill(77, 32) }, closed, text("bad"));
  const late = w.put(w.s.alice.first, w.s.channel, lateEpoch(w.s).epoch, closed, text("late"));
  const a = app(w);
  a.launch();
  assert.deepEqual(all(a, 1), newestFirst(old.found));
  ask(a, 2);
  assert.deepEqual(gets(ask(a, 2, { older: true })), [], "no key came");
  a.holdRecovery(3);
  assert.deepEqual(all(a, 3), newestFirst([late.position], old.found));
  ask(a, 4);
  assert.deepEqual(gets(ask(a, 4, { older: true })), [], "what the key opened is held");
});

test("a message whose key comes after the fetch is found by the next run too when a run was replaced while its thread was fetched", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const closed = { thread: old.ref, time: OLD };
  const late = w.put(w.s.alice.first, w.s.channel, lateEpoch(w.s).epoch, closed, text("late"));
  const a = app(w);
  a.launch();
  ask(a, 1);
  const g = only(ask(a, 1, { older: true }));
  ask(a, 2);
  assert.deepEqual(gets(ask(a, 2, { older: true })), [], "the same thread is on its way");
  assert.deepEqual(at(batch(a.give(answer(w, g), 2)).views), old.found);
  a.holdRecovery(3);
  assert.deepEqual(all(a, 3), newestFirst([late.position], old.found));
});

test("a key that comes while a search still waits for another thread of its batch tells the screens nothing of the one it has", () => {
  const w = world();
  const long = (fill: number) => {
    const old = thread(w, "old", OLD);
    for (let i = 0; i < fill; i++) w.say(text("more"), { thread: old.ref, time: OLD });
    return old;
  };
  long(200);
  const first = long(200);
  const closed = { thread: first.ref, time: OLD };
  const late = w.put(w.s.alice.first, w.s.channel, lateEpoch(w.s).epoch, closed, text("late"));
  const a = app(w);
  a.launch();
  ask(a, 1);
  const [one, two] = gets(ask(a, 1, { older: true }));
  assert.ok(one && two, "the second thread's last messages are in a get of their own");
  a.give(answer(w, one), 2);
  const fx = a.holdRecovery(3);
  assert.deepEqual([views(fx), gets(fx)], [[], []]);
  const found = batch(a.give(answer(w, two), 4));
  assert.equal(at(found.views).includes(late.position), false);
  assert.equal(found.unsearched, 1);
  assert.ok(all(a, 2).includes(late.position));
});

// ---- what is never told ----

test("a deleted text is never found: in the copy, in what the relay gives, and when its deletion comes while it is fetched", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const kept = thread(w, "kept");
  const a = next(w, saved(w));
  a.serve(a.online());
  const erase = (m: { ref: Reference }, now: number) => {
    const r = a.link.deleteMessages(w.s.channel, [m.ref], now);
    assert.ok(typeof r === "object", String(r));
    a.settle(r.effects, now);
  };
  erase(kept.closing, 1);
  assert.deepEqual(at(batch(ask(a, 1)).views), [kept.position, kept.line.position]);
  const g = only(ask(a, 1, { older: true }));
  // The relay's last answer and the deletion come in one call of the link.
  const from = w.s.wire.items.length;
  w.s.wire.put(
    6,
    signedDeletion(w.s.alice.first, {
      channel: w.s.channel,
      signerPerson: w.s.alice.id,
      name: fill(50, 16),
      targets: [old.closing.ref],
    }),
  );
  const fx = a.chunk([...answer(w, g), ...w.s.wire.push(from)], 2);
  assert.deepEqual(at(batch(fx).views), [old.position, old.line.position]);
  ask(a, 2);
  assert.equal(at(batch(ask(a, 2, { older: true })).views).includes(old.closing.position), false);
  const gone = a.link.deleteChannel(w.s.channel, 3);
  assert.ok(typeof gone === "object", String(gone));
  a.settle(gone.effects, 3);
  ask(a, 4, {});
  assert.deepEqual(all(a, 4), []);
});

/** Deletes `m` on `a`, or the whole channel with none: the relay's refusal of it, not given yet. */
function deleting(a: Link, w: World, m: { ref: Reference } | undefined, now: number): Frame[] {
  const { channel } = w.s;
  const r = m ? a.link.deleteMessages(channel, [m.ref], now) : a.link.deleteChannel(channel, now);
  assert.ok(typeof r === "object", String(r));
  const sent = sentFrames(a.settle(r.effects, now)).find((f) => f.type === "submit");
  assert.ok(sent, "the deletion is sent");
  return [{ type: "result", request: sent.request, code: 1 }];
}

/** The app link of `w` at rest, on the copy saved of it or with none. */
function online(w: World, copy: boolean): Link {
  if (copy) {
    const a = next(w, saved(w));
    a.serve(a.online());
    return a;
  }
  const a = app(w);
  a.launch();
  return a;
}

test("what a deletion the relay refuses hid is found by the next run, wherever the fetch of its thread stood", () => {
  for (const copy of [true, false])
    for (const target of ["a message", "the channel"])
      for (const refused of ["once the thread is fetched", "before its get ends"]) {
        const w = world();
        const old = thread(w, "old", OLD);
        const a = online(w, copy);
        ask(a, 1);
        const g = only(ask(a, 1, { older: true }));
        const refusal = deleting(a, w, target === "a message" ? old.closing : undefined, 2);
        const given = answer(w, g);
        const end = given.splice(-1);
        a.give(given, 3);
        const frames = refused === "before its get ends" ? [refusal, end] : [end, refusal];
        for (const f of frames) a.serve(a.give(f, 4), 4);
        const why = `${target}, ${refused}, ${copy ? "with a copy" : "with none"}`;
        assert.deepEqual(all(a, 2), newestFirst(old.found), why);
        ask(a, 3);
        assert.deepEqual(gets(ask(a, 3, { older: true })), [], `${why}: then its texts are held`);
      }
});

test("a search that takes part in a page's fetch after the refusal of a deletion does not keep what it brought as the whole thread", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const a = next(w, saved(w));
  a.serve(a.online());
  const page = a.link.page(w.s.channel, 1, old.ref);
  assert.ok(typeof page === "object", String(page));
  const g = only(a.settle(page.effects, 1));
  const refusal = deleting(a, w, old.closing, 2);
  const given = answer(w, g);
  const end = given.splice(-1);
  a.give(given, 3);
  a.give(refusal, 4);
  ask(a, 1);
  assert.deepEqual(gets(ask(a, 1, { older: true })), [], "the thread is on its way");
  a.serve(a.give(end, 5), 5);
  assert.deepEqual(all(a, 2), newestFirst(old.found));
});

test("a deletion the relay refuses takes nothing out of a batch that waits for another thread", () => {
  const w = world();
  const other = thread(w, "other", OLD);
  const old = thread(w, "old", OLD);
  const a = next(w, saved(w));
  a.serve(a.online());
  const scope = { channel: w.s.channel, root: old.ref };
  ask(a, 1, { scope });
  a.serve(ask(a, 1, { scope, older: true }), 1);
  ask(a, 2);
  const g = only(ask(a, 2, { older: true }));
  assert.deepEqual(asked(g), other.all, "the thread fetched is not asked again");
  const back = a.give(deleting(a, w, old.closing, 2), 3);
  assert.deepEqual(founds(back), []);
  assert.deepEqual(at(batch(a.give(answer(w, g), 4)).views), [...old.found, ...other.found]);
});

test("a message under a key the device lacks, one that does not open and all of a thread the relay refused count as not searched", () => {
  const w = world();
  const fine = w.say(text("fine"));
  const bad = { id: w.epoch.id, key: fill(77, 32) };
  w.put(w.s.alice.first, w.s.channel, bad, {}, text("x"));
  const late = w.s.epoch({ seals: [wrongSeal(w.s, platform.random(32))] });
  w.put(w.s.alice.first, w.s.channel, late, {}, text("late"));
  const a = app(w);
  a.launch();
  ask(a, 1);
  const found = batch(a.serve(ask(a, 1, { older: true }), 1));
  assert.deepEqual([at(found.views), found.unsearched], [[fine.position], 2]);

  const v = world();
  const old = thread(v, "old", OLD);
  const b = next(v, saved(v));
  b.serve(b.online());
  ask(b, 1);
  const refused = batch(b.serve(ask(b, 1, { older: true }), 1, 1));
  assert.deepEqual([at(refused.views), refused.unsearched], [[], old.all.length]);
  assert.deepEqual([refused.left, refused.searched], [undefined, refused.total]);
});

test("the channel scope keeps to its channel, the thread scope to its thread, and no scope takes the space, a spare of it or the Panels channel", () => {
  const w = world();
  const one = thread(w, "one");
  const two = thread(w, "two");
  const there = w.channel();
  const away = there.say(text("away"));
  const panels = w.channel();
  const hidden = panels.say(text("hidden"));
  w.inHome(head("text"));
  const spare = addChannel(w.s, spaceNonce(platform, w.s.alice.id), "bot");
  w.put(w.s.bot, spare.id, spare.epoch(), head("text"), text("spare"));
  const a = app(w);
  a.launch();
  const here = { channel: w.s.channel };
  assert.deepEqual(all(a, 1, { scope: here }), newestFirst(two.found, one.found));
  assert.deepEqual(all(a, 2, { scope: { ...here, root: one.ref } }), newestFirst(one.found));
  assert.deepEqual(all(a, 3, { scope: { channel: there.id } }), [away.position]);
  const everywhere = newestFirst([away.position], two.found, one.found);
  assert.deepEqual(all(a, 4), newestFirst([hidden.position], everywhere));
  const set = a.link.arrange({ type: "panels", channel: toHex(panels.id) }, 2);
  assert.ok(typeof set === "object", String(set));
  a.settle(set.effects, 2);
  assert.deepEqual(all(a, 5), everywhere);
  const refused = [
    { channel: panels.id },
    { channel: w.home.id },
    { channel: spare.id },
    { channel: fill(1) },
    { ...here, root: { device: fill(2), name: fill(3, 16) } },
    { root: one.ref },
  ];
  for (const scope of refused)
    assert.equal(a.link.searchOpen(6, { scope, older: false }, 3), "bad-input");
});

test("the From filter keeps the senders it names, and with none everyone", () => {
  const w = world();
  const t = thread(w, "one");
  const a = next(w, saved(w));
  a.offline();
  const found = (...from: Uint8Array[]) => {
    found.run += 1;
    return at(batch(ask(a, found.run, { from })).views);
  };
  found.run = 0;
  assert.deepEqual(found(w.s.alice.first.id), [t.position]);
  assert.deepEqual(found(w.s.bot.id), [t.line.position, t.closing.position]);
  assert.deepEqual(found(w.s.bot.id, w.s.alice.first.id), t.found);
  assert.deepEqual(found(), t.found);
});

// ---- a thread's title (search by title design) ----

/** A prompt's thread with the messages `make` writes, and what a run finds in it beside the prompt. */
function titled(make: (w: World, root: Reference) => number | undefined) {
  const w = world();
  const root = w.prompt(text("root"));
  const wanted = make(w, root.ref);
  const a = app(w);
  a.launch();
  const found = all(a, 1).filter((p) => p !== root.position);
  assert.deepEqual(found, wanted === undefined ? [] : [wanted]);
}

test("of a thread's titles only the newest that reads is found, by the bot its root names", () => {
  titled((w, thread) => {
    w.bot("title", title("first"), { thread });
    const second = w.bot("title", title("second"), { thread });
    w.bot("title", "not a title", { thread });
    w.put(w.s.alice.first, w.s.channel, w.epoch, { ...head("title"), thread }, title("another's"));
    return second.position;
  });
});

test("with its root deleted a thread has no title to find", () => {
  titled((w, thread) => {
    w.bot("title", title("first"), { thread });
    w.s.wire.put(
      6,
      signedDeletion(w.s.alice.first, {
        channel: w.s.channel,
        signerPerson: w.s.alice.id,
        name: fill(50, 16),
        targets: [thread],
      }),
    );
    return undefined;
  });
});

// ---- the runs ----

test("no run is taken before `loaded`", () => {
  const w = world();
  w.prompt(text("open")); // the start asks it, so that the link is not loaded before the answer
  const a = app(w);
  const first = a.start();
  assert.equal(a.link.searchOpen(1, EVERYWHERE, 1), "not-ready");
  a.serve(first);
  ask(a, 1);
});

test("a run replaced or stopped tells nothing of what it asked", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const a = next(w, saved(w));
  a.serve(a.online());
  ask(a, 1);
  const g = only(ask(a, 1, { older: true }));
  ask(a, 2);
  assert.deepEqual(gets(ask(a, 2, { older: true })), [], "the same thread is on its way");
  assert.deepEqual(
    founds(a.give(answer(w, g), 2)).map((f) => f.run),
    [2],
  );
  a.link.searchStop(2);
  ask(a, 3);
  const late = only(ask(a, 3, { older: true }));
  a.link.searchStop(3);
  const out = a.give(answer(w, late), 3);
  assert.deepEqual([founds(out), views(out)], [[], []]);
  ask(a, 4);
  assert.deepEqual(asked(only(ask(a, 4, { older: true }))), old.all, "nor is it kept");
});

test("a relay that started again lets a run go on", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const a = next(w, saved(w));
  a.serve(a.online());
  ask(a, 1);
  ask(a, 1, { older: true });
  a.drop(2);
  w.s.wire.incarnation = fill(8, 16);
  const on = a.serve(a.connect(60_000, w.s.wire.items.length), 60_000);
  assert.deepEqual(at(batch(on).views), old.found);
});

test("what a search fetched leaves no key of a file, and no message that waits for its key", () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const late = w.s.epoch({ seals: [wrongSeal(w.s, platform.random(32))] });
  const closed: Partial<MessageHeader> = { thread: old.ref, time: OLD };
  w.put(w.s.alice.first, w.s.channel, late, closed, text("late"));
  const file = { blob: fill(40), fileKey: fill(41), size: 4, type: "text/plain", name: "a.txt" };
  w.put(w.s.alice.first, w.s.channel, w.epoch, closed, text("file"), [file]);
  const a = next(w, saved(w));
  a.serve(a.online());
  const waiting = () => a.link.epochs().reduce((n, e) => n + (e.unopened?.count ?? 0), 0);
  const before = waiting();
  const fileGet = () => typeof a.link.getBlob(w.s.channel, file.blob, 1);
  assert.ok(all(a, 1).length > old.found.length);
  assert.deepEqual([waiting(), fileGet()], [before, "string"]);
  const r = a.link.page(w.s.channel, 2);
  assert.ok(typeof r === "object");
  a.serve(a.settle(r.effects, 2), 2);
  all(a, 2);
  assert.equal(fileGet(), "object", "the screens have the thread: its files are read");
});

test("a file of a thread opened while a search fetched it can be read, another thread of the batch let go beside it", () => {
  const w = world();
  thread(w, "other", OLD);
  const old = thread(w, "old", OLD);
  const closed: Partial<MessageHeader> = { thread: old.ref, time: OLD };
  const file = { blob: fill(40), fileKey: fill(41), size: 4, type: "text/plain", name: "a.txt" };
  w.put(w.s.alice.first, w.s.channel, w.epoch, closed, text("file"), [file]);
  const a = next(w, saved(w));
  a.serve(a.online());
  ask(a, 1);
  const g = only(ask(a, 1, { older: true }));
  const r = a.link.page(w.s.channel, 2, old.ref);
  assert.ok(typeof r === "object");
  assert.deepEqual(gets(a.settle(r.effects, 2)), [], "the same thread is on its way");
  a.give(answer(w, g), 3);
  assert.equal(typeof a.link.getBlob(w.s.channel, file.blob, 4), "object");
});

test("the text of a message deleted after a search fetched it is held no more, and its thread is not asked again", async () => {
  const w = world();
  const old = thread(w, "old", OLD);
  const a = next(w, saved(w));
  a.serve(a.online());
  // In a function of its own, so that nothing here holds the views.
  const held = () => {
    const { views } = batch(
      a.serve(ask(a, 1, { older: true, scope: { channel: w.s.channel, root: old.ref } }), 1),
    );
    const of = (position: number) =>
      new WeakRef(views.find((v) => v.position === position) as MessageView);
    return { deleted: of(old.closing.position), kept: of(old.position) };
  };
  ask(a, 1, { scope: { channel: w.s.channel, root: old.ref } });
  const refs = held();
  const from = w.s.wire.items.length;
  w.s.wire.put(
    6,
    signedDeletion(w.s.alice.first, {
      channel: w.s.channel,
      signerPerson: w.s.alice.id,
      name: fill(50, 16),
      targets: [old.closing.ref],
    }),
  );
  a.serve(a.push(from, 2), 2);
  a.lists.length = 0; // the rig's own record of what the link told
  assert.deepEqual(await stillHeld(refs), ["kept"]);
  ask(a, 2, { scope: { channel: w.s.channel, root: old.ref } });
  const again = ask(a, 2, { older: true });
  assert.deepEqual(gets(again), []);
  assert.deepEqual(at(batch(again).views), [old.position, old.line.position]);
});

// ---- the batches ----

/** A `Search` over threads of `size` items each, `held` of them in the copy, on a link that answers as `over` says, and what it asked and told. */
function batches(count: number, size: number, held: number, over: Partial<SearchLink> = {}) {
  const channel = fill(1);
  const records = Array.from({ length: count }, (_, i) => {
    const positions = Array.from({ length: size }, (_, k) => i * size + k);
    return {
      channel,
      thread: `t${i}`,
      positions,
      talk: true,
      latest: 1,
    } as unknown as ThreadRecord;
  });
  const byKey = new Map(records.map((r) => [recordKey(r), r]));
  const wanted: string[] = [];
  const search = new Search({
    reading: {
      channel: () => ({ space: false }) as unknown as ReturnType<Reading["channel"]>,
      channels: () => [channel],
      erased: () => false,
      hides: () => false,
      key: () => undefined,
      record: (key) => byKey.get(key),
      records: () => records,
    },
    asks: { askThread: (key) => void wanted.push(key) },
    guard: (_c, _n, work) => work(),
    readable: () => true,
    panels: () => false,
    copied: (key) =>
      (byKey.get(key)?.positions[0] ?? 0) >= (count - held) * size ? [] : undefined,
    drops: () => false,
    waits: () => false,
    release: () => {},
    ...over,
  });
  return { search, wanted };
}

test("a batch of the copy ends past 10,000 items, and one of older threads past one `get` of them, each with a thread at least", () => {
  const { search, wanted } = batches(30, 4_000, 7);
  const sizes: [number, string | undefined][] = [];
  for (let n = 0; n < 3; n++) {
    assert.equal(search.open(1, { scope: {}, older: true }), undefined);
    const [f] = search.told();
    assert.ok(f);
    sizes.push([f.searched, f.left]);
  }
  assert.deepEqual(sizes, [
    [12_000, "copy"],
    [24_000, "copy"],
    [28_000, "older"],
  ]);
  search.open(1, { scope: {}, older: true });
  assert.equal(wanted.length, 1);
  assert.deepEqual(search.told(), []);
  const small = batches(30, 100, 0);
  small.search.open(1, { scope: {}, older: true });
  small.search.open(1, { scope: {}, older: true });
  assert.equal(small.wanted.length, 3);
});

test("a channel that can no longer be read during a run is counted as not searched: none of its messages is listed from then on, and nothing of it is asked", () => {
  let readable = true;
  const read: string[] = [];
  const text = (position: number) =>
    ({
      ...head("text"),
      channel: fill(1),
      sender: fill(2),
      position,
      time: 1,
      text: "{}",
    }) as MessageView;
  const link = (breaksAt: number): Partial<SearchLink> => ({
    readable: () => readable,
    guard: (_channel, neutral, work) => {
      try {
        return work();
      } catch {
        readable = false;
        return neutral;
      }
    },
    copied: (key) => {
      read.push(key);
      if (read.length === breaksAt) throw new Error("a header that cannot be analysed");
      return [text(read.length)];
    },
  });
  const told = (of: Search, older = false) => {
    assert.equal(of.open(1, { scope: {}, older }), undefined);
    const [f] = of.told();
    assert.ok(f);
    return [at(f.views), f.unreadable, f.left];
  };
  // The batch that finds it: what it had read before goes too.
  const first = batches(3, 10, 3, link(2));
  assert.deepEqual(told(first.search), [[], 1, undefined]);
  assert.equal(read.length, 2, "the third thread is not read");
  // The batches after it, of the copy and of the older threads.
  [readable, read.length] = [true, 0];
  const second = batches(3, 6_000, 3, link(0));
  assert.deepEqual(told(second.search), [[1, 2], 0, "copy"]);
  readable = false;
  assert.deepEqual(told(second.search), [[], 1, undefined]);
  assert.equal(read.length, 2);
  readable = true;
  const older = batches(3, 10, 0, { readable: () => readable });
  assert.deepEqual(told(older.search, true), [[], 0, "older"]);
  readable = false;
  assert.deepEqual(told(older.search, true), [[], 1, undefined]);
  assert.deepEqual(older.wanted, []);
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
