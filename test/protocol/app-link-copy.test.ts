/**
 * The app's link over the copy its device keeps (local copy design 3, 6, 7, 9 and 11): what a launch shows with no relay, what it asks
 * once there is one, the first fill, and what is saved and scrubbed, with `AppCopy` on a disk in memory. A test named after one of the
 * model's ends with ` [model copy rule N]`; the model is `actions/scripts/2026-12-31-local-copy-model`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AppCopy, KEEP, SAVE_EVERY } from "../../src/protocol/app-copy.ts";
import { PAGE } from "../../src/protocol/app-history.ts";
import { concat, toHex } from "../../src/protocol/bytes.ts";
import { COPY_KEY } from "../../src/protocol/copy-box.ts";
import type { AppEffect, MessageView } from "../../src/protocol/index.ts";
import { beginsThread, head, rowOf, writeItem } from "../../src/protocol/items.ts";
import { labelBytes } from "../../src/protocol/labels.ts";
import type { Reference } from "../../src/protocol/messages.ts";
import { encodeName, readName } from "../../src/protocol/profile.ts";
import type { Reading } from "../../src/protocol/reading.ts";
import type { RowName } from "../../src/protocol/table.ts";
import { fill } from "../relay/world.ts";
import { after, device, NOW, next, saved, talkedAt, today } from "./app-link-copied.ts";
import {
  answer,
  answers,
  app,
  asked,
  askedLists,
  at,
  closed,
  deletes,
  finished,
  gets,
  has,
  pageOn,
  pages,
  reads,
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
import { Disk } from "./copy-rig.ts";

/** An item of alice's own in her space. */
const inHome = (w: World, row: RowName, content: string) =>
  w.put(w.s.alice.first, w.home.id, w.homeEpoch, head(row), [], content);

const loads = (fx: AppEffect[]) => fx.filter((e) => e.do === "loaded");
const comes = (fx: AppEffect[]) => fx.filter((e) => e.do === "coming").at(-1);
const positionsOf = (t: ReturnType<typeof finished>) => [
  t.position,
  t.answer.position,
  t.state.position,
];

/** The floors of the channel of `w`: of all of it, and of it without its `Done` threads. */
const floorsOf = (w: World, a: ReturnType<typeof next>) =>
  [undefined, true as const].map((open) => a.link.floor(w.s.channel, undefined, open));

/** Opens the thread rooted at `root`, as the screens do. */
const openOn = (w: World, a: ReturnType<typeof device>, root: Reference, now = 1) => {
  const r = a.link.page(w.s.channel, now, root);
  assert.ok(typeof r === "object", String(r));
  return { page: r.page, fx: a.settle(r.effects, now) };
};

/** An open prompt whose turn wrote a step and a piece and has not ended. */
function atWork(w: World) {
  const root = w.prompt();
  const start = w.bot("started", { re: root.ref, thread: root.ref });
  const line = w.bot("line", { re: start.ref, thread: root.ref });
  const change = w.bot("line-change", { closes: true, re: line.ref, thread: root.ref });
  const piece = w.bot("piece", { re: start.ref, thread: root.ref });
  const all = [root, start, line, change, piece].map((m) => m.position);
  return { ...root, start, line, change, piece, all };
}

/** An answered prompt, not `Done`. */
function talked(w: World) {
  const root = w.prompt();
  const answer = w.bot("not-run", { re: root.ref, thread: root.ref });
  return { ...root, answer, all: [root.position, answer.position] };
}

test("with no relay a launch shows the threads not `Done` from the copy, an unclosed piece with them, and says that they are all [model copy rule 1]", () => {
  const w = world();
  inHome(w, "device", encodeName("device", "laptop"));
  const done = finished(w);
  const open = talked(w);
  const turn = atWork(w);
  const state = w.state(working(turn.ref));
  const a = next(w, saved(w));
  const fx = a.offline();
  const shown = [...open.all, turn.position, turn.start.position, turn.line.position];
  assert.deepEqual(toldAt(fx), [...shown, turn.piece.position, state], "no change of a step");
  assert.equal(views(fx).find((v) => v.position === turn.line.position)?.alone, true);
  assert.deepEqual(sentFrames(fx), []);
  assert.equal(a.link.loaded, true);
  assert.equal(loads(fx).length, 1);
  assert.ok(at(fx, "loaded") < at(fx, "states"));
  assert.deepEqual(comes(fx), { do: "coming", all: false, channels: [] });
  assert.equal(has(fx, "devices"), true, "who is in");
  assert.deepEqual(
    fx.flatMap((e) => (e.do === "names" ? e.names.map((n) => n.name) : [])),
    ["laptop"],
  );
  assert.equal(a.link.floor(w.s.channel), done.answer.position + 1);
});

test("with no relay the pages come from the copy to its end, and then the ask waits [local copy design 11]", () => {
  const w = world();
  const old = finished(w);
  const done = finished(w);
  const d = saved(w);
  const a = next(w, d);
  a.offline();
  const first = pageOn(w, a);
  assert.deepEqual(toldAt(first.fx), [...positionsOf(old), ...positionsOf(done)]);
  assert.deepEqual(pages(first.fx), [{ page: first.page, done: true, root: undefined }]);
  assert.equal(a.link.floor(w.s.channel), 0);
});

test("a page ends where the copy does, so that what it holds is shown with no relay", () => {
  const w = world();
  const past = NOW - KEEP - 1;
  const old = talkedAt(w, past);
  const done = finished(w);
  const d = saved(w);
  const a = next(w, d);
  a.offline();
  const first = pageOn(w, a);
  assert.deepEqual(toldAt(first.fx), positionsOf(done));
  assert.deepEqual(pages(first.fx), [{ page: first.page, done: false, root: undefined }]);
  assert.equal(a.link.floor(w.s.channel), old.answer.position + 1);
  const second = pageOn(w, a, 2);
  assert.deepEqual(pages(second.fx), [], "it waits for the relay");
});

/** A closed thread of `messages` messages. */
function long(w: World, messages: number) {
  const root = w.prompt();
  for (let i = 2; i < messages; i++) w.say({ thread: root.ref });
  const answer = w.bot("not-run", { re: root.ref, thread: root.ref });
  return { ...root, answer, state: closed(w, root.ref) };
}

/** A device that saved all of `w` and one more thread closed, `lost`, which `make` writes, whose file is then gone. */
function withLost(w: World, make: (w: World) => ReturnType<typeof long> = finished) {
  const d = saved(w);
  const names = d.disk.threads();
  const lost = make(w);
  d.serve(d.push(d.from), 1);
  d.link.saveCopy(true);
  const [file, ...more] = d.disk.threads().filter((name) => !names.includes(name));
  assert.ok(file && !more.length, "the file of that thread alone is new");
  d.disk.files.delete(file);
  return { d: { ...d, from: w.s.wire.items.length }, lost };
}

test("a page whose newest thread left the copy draws what the copy holds, asks the relay only for what it lacks, and ends with its answer [local copy design 7 and 11]", () => {
  const w = world();
  const below = finished(w);
  const old = talkedAt(w, NOW - KEEP - 1);
  const a = next(w, saved(w));
  a.serve(a.online());
  const { page, fx } = pageOn(w, a);
  assert.deepEqual(asked(fx), positionsOf(old));
  assert.deepEqual(toldAt(fx), positionsOf(below));
  assert.deepEqual(pages(fx), [], "it ends with the relay's answer");
  assert.equal(a.link.floor(w.s.channel), old.answer.position + 1);
  const then = a.serve(fx, 1).slice(fx.length);
  assert.deepEqual(toldAt(then), positionsOf(old));
  assert.deepEqual(pages(then), [{ page, done: true, root: undefined }]);
  assert.equal(a.link.floor(w.s.channel), 0);
});

test("with no relay a thread whose file is lost hides none of those below it, and comes alone once there is one [local copy design 5 and 11]", () => {
  const w = world();
  const old = talkedAt(w, NOW - KEEP - 1);
  const below = [finished(w), finished(w)];
  const { d, lost } = withLost(w);
  const late = finished(w);
  const a = next(w, d);
  const start = a.offline();
  assert.deepEqual(floorsOf(w, a), [lost.answer.position + 1, 0]);
  const first = pageOn(w, a, 0);
  assert.deepEqual(toldAt(first.fx), below.flatMap(positionsOf));
  assert.deepEqual(pages(first.fx), [{ page: first.page, done: false, root: undefined }]);
  assert.deepEqual(floorsOf(w, a), [old.answer.position + 1, 0], "where the copy ends");
  const dial = start.find((e) => e.do === "dial");
  assert.ok(dial?.do === "dial");
  a.settle(a.link.closed(dial.conn, 1), 1);
  const on = a.connect(60_000, d.from);
  const all = a.serve(on, 60_000);
  assert.deepEqual(toldAt(all), positionsOf(lost), "the page asked it for the screens");
  assert.equal(asked(all).filter((p) => p === lost.position).length, 1);
  assert.deepEqual(
    floorsOf(w, a),
    [late.answer.position + 1, 0],
    "closed meanwhile: a page is to bring it",
  );
  const second = pageOn(w, a, 60_001);
  assert.deepEqual([toldAt(second.fx), gets(second.fx)], [positionsOf(late), []]);
  assert.deepEqual(floorsOf(w, a), [old.answer.position + 1, 0]);
  const third = a.serve(pageOn(w, a, 60_002).fx, 60_002);
  assert.deepEqual(toldAt(third), positionsOf(old));
  assert.deepEqual(floorsOf(w, a), [0, 0]);
});

for (const refused of [false, true])
  test(`the start set answered leaves what is shown below a thread whose file is lost, ${refused ? "refused" : "still on its way"}, where it is`, () => {
    const w = world();
    const below = finished(w);
    const { d, lost } = withLost(w);
    const fresh = talked(w);
    const a = next(w, d);
    const first = a.online();
    const page = pageOn(w, a, 0);
    assert.deepEqual(toldAt(page.fx), positionsOf(below));
    const out = gets([...first, ...page.fx]);
    const ofLost = (g: (typeof out)[number]) =>
      g.positions.some((p) => p.position === lost.position);
    if (refused)
      for (let todo = out.filter(ofLost); todo.length; )
        todo = todo.flatMap((g) => gets(a.give(answer(w, g, 1), 0)));
    const then = out.filter((g) => !ofLost(g)).flatMap((g) => a.give(answer(w, g), 0));
    assert.equal(has(then, "settled"), true);
    assert.deepEqual(toldAt(then), fresh.all);
    assert.deepEqual(floorsOf(w, a), [1, 0]);
  });

test("a page of the Panels channel ends above its controls, which no copy holds, and the next one with them [local copy design 3]", () => {
  const w = world();
  inHome(w, "sidebar", writeItem("sidebar", { sections: [], panels: toHex(w.s.channel) }));
  const old = finished(w);
  const control = w.say({ ...head("control"), to: w.s.bot.id });
  const text = finished(w);
  const a = next(w, saved(w));
  a.serve(a.online());
  const first = pageOn(w, a);
  assert.deepEqual([toldAt(first.fx), gets(first.fx)], [positionsOf(text), []]);
  assert.deepEqual(pages(first.fx), [{ page: first.page, done: false, root: undefined }]);
  assert.equal(a.link.floor(w.s.channel), control.position + 1);
  const second = pageOn(w, a, 2);
  assert.deepEqual([toldAt(second.fx), pages(second.fx)], [positionsOf(old), []]);
  const then = a.serve(second.fx, 2).slice(second.fx.length);
  assert.deepEqual(toldAt(then), [control.position]);
  assert.deepEqual(pages(then), [{ page: second.page, done: true, root: undefined }]);
});

test("a thread whose file is lost and that the relay refuses leaves the others shown, is waited for, and the next page asks it again", () => {
  const w = world();
  const below = finished(w);
  const { d, lost } = withLost(w);
  const a = next(w, d);
  const all = a.online();
  const page = pageOn(w, a, 0);
  assert.deepEqual(toldAt(page.fx), positionsOf(below));
  assert.deepEqual(pages(page.fx), [{ page: page.page, done: false, root: undefined }]);
  for (let fx = [...all, ...page.fx]; gets(fx).length; all.push(...fx))
    fx = gets(fx).flatMap((g) => a.give(answer(w, g, 1), 0));
  assert.deepEqual(comes(all), { do: "coming", all: false, channels: [w.s.channel] });
  assert.deepEqual(floorsOf(w, a), [1, 0], "what is shown stays shown");
  const more = pageOn(w, a, 2);
  const again = a.serve(more.fx, 2);
  assert.deepEqual(toldAt(again), positionsOf(lost));
  assert.deepEqual(pages(again), [{ page: more.page, done: true, root: undefined }]);
  assert.deepEqual(floorsOf(w, a), [0, 0]);
  assert.deepEqual(comes(again), { do: "coming", all: false, channels: [] });
});

test("with no relay the threads of the copy fill a page, and one of a whole page's messages that it lost takes none of their place [local copy design 5 and 11]", () => {
  const w = world();
  const below = [finished(w), finished(w)];
  const { d } = withLost(w, () => long(w, 110));
  const a = next(w, d);
  a.offline();
  const first = pageOn(w, a, 0);
  assert.deepEqual(toldAt(first.fx), below.flatMap(positionsOf));
  assert.deepEqual(pages(first.fx), [{ page: first.page, done: false, root: undefined }]);
  assert.deepEqual(floorsOf(w, a), [1, 0]);
  assert.deepEqual(pages(pageOn(w, a, 0).fx), [], "the next has nothing to draw: it waits");
  assert.deepEqual(floorsOf(w, a), [1, 0]);
});

/** A device that saved all of `w` and three more threads `closed`, of 60 messages each, whose files are then gone. */
function withLong(w: World) {
  const d = saved(w);
  const names = d.disk.threads();
  const closed = [long(w, 60), long(w, 60), long(w, 60)] as const;
  d.serve(d.push(d.from), 1);
  d.link.saveCopy(true);
  for (const name of d.disk.threads()) if (!names.includes(name)) d.disk.files.delete(name);
  return { d: { ...d, from: w.s.wire.items.length }, closed };
}

test("a page looks for a thread of the copy past those it lacks no further than a page of messages, and asks no more than that [local copy design 7]", () => {
  const w = world();
  const below = finished(w);
  const { d, closed } = withLong(w);
  const a = next(w, d);
  // The relay refuses them to the copy, which asks for them at once.
  for (let owed = gets(a.online()); owed.length; )
    owed = owed.flatMap((g) => gets(a.give(answer(w, g, 1), 0)));
  assert.equal(a.link.floor(w.s.channel), closed[2].answer.position + 1);
  const [oldest, ...newest] = closed;
  const first = pageOn(w, a);
  assert.deepEqual([toldAt(first.fx), pages(first.fx)], [[], []], "it waits for the relay");
  const given = a.serve(first.fx, 1);
  for (const t of newest) assert.ok(toldAt(given).includes(t.position));
  assert.ok(!asked(given).includes(oldest.position));
  assert.deepEqual(pages(given), [{ page: first.page, done: false, root: undefined }]);
  const second = pageOn(w, a, 2);
  assert.deepEqual(toldAt(second.fx), positionsOf(below));
  assert.ok(asked(second.fx).includes(oldest.position), "the last one is asked beside it");
});

test("where the relay cannot be waited for, a page with no thread of the copy to draw uncovers what the screens hold below, a page of messages at a time [local copy design 11]", () => {
  const w = world();
  talked(w); // open: the screens have it from the launch
  const { d, closed } = withLong(w);
  const a = next(w, d);
  a.offline();
  assert.deepEqual(floorsOf(w, a), [closed[2].answer.position + 1, 0]);
  const one = pageOn(w, a, 0);
  assert.deepEqual(pages(one.fx), [{ page: one.page, done: false, root: undefined }]);
  assert.deepEqual(floorsOf(w, a), [closed[0].answer.position + 1, 0]);
  const two = pageOn(w, a, 0);
  assert.deepEqual(pages(two.fx), [{ page: two.page, done: false, root: undefined }]);
  assert.deepEqual(floorsOf(w, a), [1, 0]);
  assert.deepEqual(pages(pageOn(w, a, 0).fx), [], "nothing is left to uncover: it waits");
});

for (const copied of [true, false])
  test(`a page asked once the connection is lost, the start answered before, ${copied ? "uncovers what the screens hold below a thread the copy lacks" : "waits for the relay with no copy, as it always did"} [local copy design 11]`, () => {
    const w = world();
    const open = talked(w);
    const { d, lost } = withLost(w);
    const a = copied ? next(w, d) : app(w, {}, today);
    for (let owed = gets(a.connect(0, copied ? d.from : 0)); owed.length; )
      owed = owed.flatMap((g) => {
        const refuses = g.positions.some((p) => p.position === lost.position);
        return gets(a.give(answer(w, g, refuses ? 1 : 0), 0));
      });
    assert.ok(a.link.floor(w.s.channel) > open.position);
    a.drop(1);
    const page = pageOn(w, a, 1);
    assert.deepEqual(pages(page.fx).length, copied ? 1 : 0);
    assert.equal(a.link.floor(w.s.channel), copied ? 1 : lost.answer.position + 1);
  });

test("a page asked before the start set is answered does not wait for the relay where the screens hold something below a thread the copy lacks [local copy design 11]", () => {
  const w = world();
  talked(w);
  const { d } = withLost(w);
  talked(w); // new: the start set is to bring it
  const a = next(w, d);
  const first = a.online();
  const page = pageOn(w, a, 0);
  assert.equal(has([...first, ...page.fx], "settled"), false);
  assert.deepEqual(pages(page.fx), [{ page: page.page, done: false, root: undefined }]);
  assert.deepEqual(floorsOf(w, a), [1, 0]);
});

test("a page asked while the first fill is under way never says the channel is read to its first message before it is [local copy design 6]", () => {
  const w = world();
  const roots = Array.from({ length: 50 }, () => {
    const root = w.prompt();
    w.bot("not-run", { re: root.ref, thread: root.ref });
    for (let k = 0; k < 5; k++) stateField(w, w.s.alice.first, root.ref, "done", NOW);
    return root;
  });
  const a = device(w);
  const all = a.start();
  const owed = gets(all);
  const take = (fx: AppEffect[]) => {
    all.push(...fx);
    owed.push(...gets(fx));
  };
  const one = () => take(a.give(answer(w, owed.shift() as (typeof owed)[number]), 1));
  while (owed.length && !has(all, "states")) one();
  one(); // the newest threads are in the copy, and the others on their way
  const mine = pageOn(w, a);
  take(mine.fx);
  const missing = () => roots.filter((r) => !toldAt(all).includes(r.position)).length;
  assert.ok(missing() > 0);
  assert.deepEqual(pages(mine.fx), [{ page: mine.page, done: false, root: undefined }]);
  assert.ok(a.link.floor(w.s.channel) > 0);
  const more = pageOn(w, a);
  take(more.fx);
  while (owed.length) one();
  assert.equal(missing(), 0);
  assert.equal(pages(all).at(-1)?.done, true);
  assert.equal(a.link.floor(w.s.channel), 0);
});

test("a launch with nothing new asks the relay for nothing [model copy rule 1]", () => {
  const w = world();
  inHome(w, "device", encodeName("device", "laptop"));
  talkedAt(w, NOW - KEEP - 1); // it left the copy, which knows that it was `Done`
  finished(w);
  const open = talked(w);
  const a = next(w, saved(w));
  const fx = a.online();
  assert.deepEqual(
    reads(fx).map((f) => f.type),
    ["read-light"],
  );
  assert.deepEqual(gets(fx), []);
  assert.deepEqual(toldAt(fx), open.all, "each once");
  assert.equal(loads(fx).length, 2, "at the launch, and where the pass ended");
});

test("a launch asks only what is new, and shows it where its thread is shown [model copy rule 1]", () => {
  const w = world();
  const done = finished(w);
  const open = talked(w);
  const d = saved(w);
  const reply = w.say({ thread: open.ref });
  const quiet = w.say({ thread: done.ref });
  const fresh = talked(w);
  const closedNow = finished(w);
  const a = next(w, d);
  const first = a.online();
  assert.deepEqual(asked(first), [
    reply.position,
    quiet.position,
    ...fresh.all,
    ...positionsOf(closedNow),
  ]);
  const last = loads(first).at(-1);
  assert.ok(last?.do === "loaded");
  assert.equal(last.passed.get(toHex(w.s.channel)), closedNow.state.position);
  assert.deepEqual(toldAt(first), open.all, "the pass is told before what it brought");
  const then = a.serve(first).slice(first.length);
  assert.deepEqual(toldAt(then), [reply.position, ...fresh.all]);
  assert.deepEqual(asked(then), [], "nothing is asked twice");
  const page = pageOn(w, a);
  assert.deepEqual(gets(page.fx), []);
  assert.deepEqual(toldAt(page.fx), [
    ...positionsOf(done),
    quiet.position,
    ...positionsOf(closedNow),
  ]);
});

test("a turn still at work is asked whole, with its steps, and drawn from the copy before [model copy rule 1]", () => {
  const w = world();
  const turn = atWork(w);
  const a = next(w, saved(w));
  const fx = a.online();
  assert.deepEqual(askedLists(fx), [turn.all]);
  const then = a.serve(fx).slice(fx.length);
  assert.deepEqual(toldAt(then), [turn.position, turn.line.position, turn.change.position]);
  assert.deepEqual(
    views(then).map((v) => [v.alone, v.stepped]),
    [
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ],
    "the step has its state now, and says its time",
  );
});

test("a step that ended while the app was closed is told ended, its turn still at work and its thread whole in the copy [model copy rule 1]", () => {
  const w = world();
  const root = w.prompt();
  const start = w.bot("started", { re: root.ref, thread: root.ref });
  const line = w.bot("line", { re: start.ref, thread: root.ref });
  const d = saved(w);
  const change = w.bot("line-change", { closes: true, re: line.ref, thread: root.ref });
  const a = next(w, d);
  const first = a.online();
  assert.equal(views(first).find((v) => v.position === line.position)?.alone, undefined);
  assert.deepEqual(asked(first), [change.position], "what it has is not asked again");
  const all = a.serve(first);
  assert.deepEqual(toldAt(all.slice(first.length)), [change.position]);
  assert.deepEqual(gets(openOn(w, a, root.ref).fx), [], "it is whole again");
});

test("a run keeps no header of the threads that left the copy, but while the screens have them [local copy design 4]", () => {
  const w = world();
  const old = Array.from({ length: 20 }, () => talkedAt(w, NOW - KEEP - 1));
  const kept = talked(w);
  const disk = new Disk();
  let reading: Reading | undefined;
  const a = device(w, disk, undefined, {
    copy: (of) => {
      reading = of.reading;
      return new AppCopy({ ...of, disk });
    },
  });
  /** The prompts whose header the run holds. */
  const held = () =>
    (reading?.stubsOf(w.s.channel) ?? []).flatMap((s) => (beginsThread(s.h) ? [s.position] : []));
  assert.deepEqual(toldAt(a.launch()), kept.all);
  assert.deepEqual(held(), [kept.position], "in the first run, as after a launch from the copy");
  for (const now of [1, 2]) {
    assert.deepEqual(toldAt(a.serve(pageOn(w, a, now).fx, now)), old.flatMap(positionsOf));
    assert.equal(a.link.drop(w.s.channel).length, old.length * 3);
    assert.deepEqual(held(), [kept.position], "a page gave them, and a drop took them");
  }
  a.serve(pageOn(w, a, 3).fx, 3);
  assert.equal(held().length, old.length + 1, "the screens have them");
});

/** `device` of `w`, with what each drop hands its copy to let go of and whether the run holds the header at a position. */
function dropping(w: World, disk = new Disk(), before?: Parameters<typeof device>[2]) {
  let reading: Reading | undefined;
  const handed: string[][] = [];
  const a = device(w, disk, before, {
    copy: (of) => {
      reading = of.reading;
      const copy = new AppCopy({ ...of, disk });
      const dropped = copy.dropped.bind(copy);
      copy.dropped = (threads) => {
        const keys = [...threads];
        handed.push(keys);
        dropped(keys);
      };
      return copy;
    },
  });
  return { ...a, handed, holds: (position: number) => reading?.pointStub(position) !== undefined };
}

test("a drop hands the copy the threads the screens have, not each one it may let go of", () => {
  const w = world();
  Array.from({ length: 20 }, () => talkedAt(w, NOW - KEEP - 1));
  Array.from({ length: PAGE }, () => finished(w)); // two messages each: a page gives half of them
  const handed = (a: ReturnType<typeof dropping>) => {
    a.serve(pageOn(w, a).fx);
    a.link.drop(w.s.channel);
    return a.handed.map((threads) => threads.length);
  };
  const d = dropping(w);
  d.launch();
  d.link.saveCopy(true);
  assert.deepEqual(handed(d), [PAGE / 2]);
  const a = dropping(w, d.disk.clone(), d);
  a.offline(); // nothing is saved again before the drop
  assert.deepEqual(handed(a), [PAGE / 2], "as after a launch from the copy");
});

test("a drop lets go of a header of a thread the screens never had [local copy design 4]", () => {
  const w = world();
  // A thread of a control alone is on no page, and a field asks for no thread.
  const { ref } = w.say({ ...head("control"), to: w.s.bot.id });
  finished(w);
  const a = dropping(w);
  a.launch();
  a.link.saveCopy(true);
  const since = w.s.wire.items.length;
  const first = closed(w, ref);
  closed(w, ref); // the first state is of no use now
  a.push(since);
  assert.ok(a.holds(first.position));
  a.link.drop(w.s.channel);
  assert.equal(a.holds(first.position), false);
});

test("a step whose turn ended while the app was closed says no state until its thread is opened, and the thread when it last changed [local copy design 4 and 7]", () => {
  const w = world();
  const root = w.prompt();
  const start = w.bot("started", { re: root.ref, thread: root.ref });
  const line = w.bot("line", { re: start.ref, thread: root.ref });
  const d = saved(w);
  const later = NOW + 5;
  const change = w.bot("line-change", {
    closes: true,
    re: line.ref,
    thread: root.ref,
    time: later,
  });
  const end = w.bot("closing", { closes: true, re: start.ref, thread: root.ref });
  const a = next(w, d);
  const first = a.online();
  assert.deepEqual(asked(first), [end.position]);
  const then = a.serve(first).slice(first.length);
  assert.deepEqual(
    views(then).map((v) => [v.position, v.again, v.alone, v.stepped]),
    [
      [root.position, true, undefined, later],
      [line.position, true, true, undefined],
      [end.position, false, undefined, undefined],
    ],
  );
  const { fx } = openOn(w, a, root.ref);
  const all = [root, start, line, change, end].map((m) => m.position);
  assert.deepEqual(askedLists(fx), [all]);
  const opened = a.serve(fx, 1).slice(fx.length);
  assert.deepEqual(
    views(opened).map((v) => [v.position, v.alone, v.stepped]),
    [
      [root.position, undefined, undefined],
      [line.position, undefined, undefined],
      [change.position, undefined, undefined],
    ],
  );
});

for (const from of ["the copy", "nothing"])
  test(`a thread started from ${from} and opened says no time of a step once the reply that had it is deleted`, () => {
    const w = world();
    const root = w.prompt({ time: NOW - 9000 });
    const thread = root.ref;
    const turn = (re: Reference, time: number) => {
      const start = w.bot("started", { re, thread, time });
      const line = w.bot("line", { re: start.ref, thread, time });
      w.bot("line-change", { closes: true, re: line.ref, thread, time: time + 100 });
      w.bot("closing", { closes: true, re: start.ref, thread, time: time + 200 });
      return start;
    };
    turn(root.ref, NOW - 8000);
    const prompt = w.prompt({ thread, time: NOW - 5000 });
    const last = turn(prompt.ref, NOW - 4000);
    closed(w, thread);
    const a = from === "the copy" ? next(w, saved(w)) : device(w);
    a.serve(a.connect(0, from === "the copy" ? w.s.wire.items.length : 0));
    const { fx } = openOn(w, a, thread);
    const stepOf = (told: AppEffect[]) =>
      views(told).flatMap((v) => (v.position === root.position ? [v.stepped] : []));
    assert.deepEqual(
      stepOf(fx),
      [NOW - 3900],
      "drawn from the copy, which has no change of a step",
    );
    const all = a.serve(fx, 1);
    const deleted = a.link.deleteMessages(w.s.channel, [last.ref], 2);
    assert.ok(typeof deleted === "object", String(deleted));
    all.push(...a.settle(deleted.effects, 2));
    assert.equal(stepOf(all).at(-1), undefined, "the steps told say it");
  });

test("a step of a turn that began and ended while the app was closed is told as the copy's alone, in a thread whose earlier steps it lacks [local copy design 7]", () => {
  const w = world();
  const root = w.prompt();
  const turn = (re: Reference, time = NOW) => {
    const start = w.bot("started", { re, thread: root.ref });
    const line = w.bot("line", { re: start.ref, thread: root.ref });
    w.bot("line-change", { closes: true, re: line.ref, thread: root.ref, time });
    w.bot("closing", { closes: true, re: start.ref, thread: root.ref });
    return line;
  };
  turn(root.ref);
  const d = saved(w);
  const line = turn(w.prompt({ thread: root.ref }).ref, NOW + 5);
  const a = next(w, d);
  const all = a.serve(a.online());
  const told = views(all).filter((v) => v.position === line.position);
  assert.deepEqual(
    told.map((v) => v.alone),
    [true],
  );
  const first = views(all).filter((v) => v.position === root.position);
  assert.deepEqual(
    first.map((v) => v.stepped),
    [NOW, NOW + 5],
  );
});

for (const ends of [false, true])
  test(`a step that ended while the app was closed is told ended where its thread is open again before the start set is answered${ends ? ", and over once more after" : ""} [local copy design 4 and 7]`, () => {
    const w = world();
    const root = w.prompt();
    const thread = root.ref;
    const turn = w.bot("started", { re: root.ref, thread });
    const line = w.bot("line", { re: turn.ref, thread });
    const d = saved(w);
    const change = w.bot("line-change", { closes: true, re: line.ref, thread });
    w.bot("closing", { closes: true, re: turn.ref, thread });
    const a = next(w, d);
    const first = a.online();
    const live = w.s.wire.items.length;
    const again = w.prompt({ thread });
    const now = w.bot("started", { re: again.ref, thread });
    const running = w.bot("line", { re: now.ref, thread });
    const all = a.serve([...first, ...a.push(live, 1)], 1);
    assert.ok(toldAt(all).includes(change.position));
    const shown = (p: number) => views(all).findLast((v) => v.position === p);
    assert.equal(shown(running.position)?.alone, undefined, "the step at work keeps its state");
    assert.equal(asked(all).filter((p) => p === change.position).length, 1);
    if (!ends) return;
    const end = w.s.wire.items.length;
    w.bot("closing", { closes: true, re: now.ref, thread });
    all.push(...a.serve(a.push(end, 2), 2));
    assert.equal(shown(line.position)?.alone, undefined);
  });

test("a thread closed on another device meanwhile, and one opened again, are as they are there", () => {
  const w = world();
  const open = talked(w);
  const done = finished(w);
  const d = saved(w);
  const shut = closed(w, open.ref);
  const again = stateField(w, w.s.alice.first, done.ref, "active");
  const a = next(w, d);
  const first = a.online();
  assert.deepEqual(asked(first), [shut.position, again.position]);
  const then = a.serve(first).slice(first.length);
  assert.deepEqual(
    toldAt(then),
    [done.position, done.answer.position, done.state.position, shut.position, again.position].sort(
      (x, y) => x - y,
    ),
  );
});

test("a relay that started again reads on from the saved point, and only what is new is asked [model copy rule 2]", () => {
  const w = world();
  const open = talked(w);
  const d = saved(w);
  const reply = w.say({ thread: open.ref });
  w.s.wire.incarnation = fill(8, 16);
  const a = next(w, d);
  const first = a.online();
  assert.deepEqual(asked(first), [reply.position]);
  assert.deepEqual(toldAt(a.serve(first)), [...open.all, reply.position]);
});

test("a relay put back leaves the conversation of the copy on the screens, at the next launch too [model copy rule 3]", () => {
  const w = world();
  const open = talked(w);
  const d = saved(w);
  w.s.wire.items.pop();
  const a = next(w, d);
  const first = a.connect(0, w.s.wire.items.length, () => [w.s.wire.head()]);
  assert.deepEqual(toldAt(first), open.all);
  assert.equal(has(a.link.tick(1), "persist"), false);
  const stopped = device(w, d.disk.clone(), d, {
    stored: { ...storedOf(d.writes), putBack: true },
  });
  const fx = stopped.offline();
  assert.deepEqual(toldAt(fx), open.all);
  assert.ok(fx.some((e) => e.do === "deliver" && e.out.do === "put-back"));
  assert.ok(stopped.disk.files.size > 0);
});

test("with no signed head to go on from the copy is erased, and the device reads from the start [local copy design 6]", () => {
  const w = world();
  const open = talked(w);
  const d = saved(w);
  const a = device(w, d.disk.clone());
  const fx = a.start();
  assert.deepEqual(toldAt(fx), [], "nothing is drawn");
  assert.deepEqual([...a.disk.files.keys()], []);
  assert.deepEqual(toldAt(a.serve(fx)), open.all);
  a.link.saveCopy(true);
  assert.ok(a.disk.files.has(COPY_KEY), "and a new one is made");
});

test("a device with its signed head and no copy reads from the start, and the relay is held to that head [local copy design 6]", () => {
  const w = world();
  const open = talked(w);
  const d = saved(w);
  const given = (a: ReturnType<typeof device>) =>
    a.start().flatMap((e) => (e.do === "dial" ? [e.purpose] : []));
  const over = { stored: storedOf(d.writes) };
  const a = device(w, new Disk(), undefined, over);
  assert.deepEqual(toldAt(a.serve(a.start())), open.all);
  const last = w.s.wire.items.pop();
  assert.ok(last);
  assert.ok(
    given(device(w, new Disk(), undefined, over)).includes("upload"),
    "one that lost items",
  );
  w.s.wire.items.unshift(last);
  assert.ok(
    given(device(w, new Disk(), undefined, over)).includes("upload"),
    "one that moved them",
  );
});

test("a relay found at fault before draws nothing of the copy and erases nothing", () => {
  const w = world();
  talked(w);
  const d = saved(w);
  const a = device(w, d.disk.clone(), d, { stored: { ...storedOf(d.writes), fault: true } });
  const fx = a.offline();
  assert.deepEqual(toldAt(fx), []);
  assert.equal(has(fx, "loaded"), false);
  assert.deepEqual(a.disk.files, d.disk.files);
});

test("a copy whose logs are refused, or not known to this version, is erased, and the device reads from the start, once [local copy design 5]", () => {
  const w = world();
  const open = talked(w);
  const d = saved(w);
  for (const signed of [undefined, concat([labelBytes("device-entry"), fill(9, 4)])]) {
    const disk = d.disk.clone();
    const a = device(w, disk, d, {
      copy: (of) => {
        const copy = new AppCopy({ ...of, disk });
        const launch = copy.launch.bind(copy);
        copy.launch = () => {
          const launched = launch();
          const [entry] = launched?.point.logs ?? [];
          const last = launched?.point.logs.at(-1);
          assert.ok(launched && entry && last);
          launched.point.logs.push({
            ...entry,
            ...(signed && { signed }),
            position: last.position + 1,
          });
          return launched;
        };
        return copy;
      },
    });
    const fx = a.start();
    assert.ok(!fx.some((e) => e.do === "deliver" && ["fault", "update-needed"].includes(e.out.do)));
    assert.deepEqual([...disk.files.keys()], []);
    assert.deepEqual(toldAt(a.serve(fx)), open.all);
  }
});

test("a deletion read after the launch takes its text out of the files at once [model copy rule 5]", () => {
  const w = world();
  const open = talked(w);
  const reply = w.say({ thread: open.ref });
  const done = finished(w);
  const d = saved(w);
  deletes(w, [reply.ref, done.ref, done.answer.ref, done.state.ref]);
  const a = next(w, d);
  const before = a.disk.threads();
  const fx = a.online();
  assert.ok(fx.some((e) => e.do === "deliver" && e.out.do === "deletion"));
  assert.equal(before.length, 2);
  assert.equal(a.disk.threads().length, 1, "before any save");
  const b = device(w, a.disk.clone(), after(d, a));
  assert.deepEqual(toldAt(b.offline()), open.all);
});

test("a deletion made here and not sent yet hides its message at the next launch, and leaves its text in the files [local copy design 9]", () => {
  const w = world();
  const open = talked(w);
  const reply = w.say({ thread: open.ref });
  const d = saved(w);
  d.drop(2);
  const made = d.link.deleteMessages(w.s.channel, [reply.ref], 3);
  assert.ok(typeof made === "object");
  d.settle(made.effects, 3);
  const a = next(w, d);
  assert.deepEqual(toldAt(a.offline()), open.all);
  assert.deepEqual(a.disk.threads(), d.disk.threads());
});

test("a deletion that a later message makes cover one of the copy takes it out of the files at once [local copy design 9]", () => {
  const w = world();
  const open = talked(w);
  const gone = w.say({ thread: open.ref });
  const link = { device: w.s.alice.first.id, name: fill(88, 16) };
  w.say({ ...head("change"), thread: open.ref, re: link }); // names one that comes later
  const d = saved(w);
  deletes(w, [gone.ref]);
  const a = next(w, d);
  a.serve(a.online());
  const before = a.disk.threads();
  const since = w.s.wire.items.length;
  w.say({ ...head("change"), name: link.name, thread: open.ref, re: gone.ref });
  a.push(since);
  assert.notDeepEqual(a.disk.threads(), before, "its file is written again");
  const b = device(w, a.disk.clone(), after(d, a));
  assert.deepEqual(toldAt(b.offline()), open.all);
});

test("a turn begun meanwhile is asked whole, once", () => {
  const w = world();
  talked(w);
  const d = saved(w);
  const turn = atWork(w);
  const a = next(w, d);
  assert.deepEqual(askedLists(a.online()), [turn.all]);
});

test("the first launch fills the copy behind the start, with nothing of it told, and then a page asks for nothing [local copy design 6]", () => {
  const w = world();
  const done = finished(w);
  const open = talked(w);
  const d = device(w);
  const told = d.launch();
  assert.deepEqual(toldAt(told), open.all);
  assert.deepEqual(askedLists(told).at(-1), [done.position, done.answer.position]);
  assert.ok(at(told, "states") > at(told, "loaded"));
  assert.deepEqual(comes(told), { do: "coming", all: false, channels: [] });
  const page = pageOn(w, d);
  assert.deepEqual(gets(page.fx), []);
  assert.deepEqual(toldAt(page.fx), positionsOf(done));
});

test("the first fill asks the newest first, and nothing of a thread that is `Done` and 90 days old [local copy design 4]", () => {
  const w = world();
  const old = talkedAt(w, NOW - KEEP - 1);
  const kept = talkedAt(w, NOW - KEEP);
  const many = Array.from({ length: 130 }, () => finished(w));
  const d = device(w);
  const all = d.launch();
  const lists = askedLists(all).slice(-2);
  const wanted = [kept, ...many].flatMap((t) => [t.position, t.answer.position]);
  assert.deepEqual(sorted(lists.flat()), wanted, "the states were asked");
  assert.ok((lists[0]?.[0] as number) > (lists[1]?.at(-1) as number));
  assert.equal(asked(all).includes(old.position), false);
});

test("the states are told when what their round still had to ask is deleted while it waits for the window", () => {
  const w = world();
  const gone = finished(w);
  const long = finished(w);
  for (let i = 0; i < 770; i++) w.say({ thread: long.ref }); // its `get`s fill the window
  const d = device(w);
  const states = [gone, long].map((t) => t.state.position);
  assert.deepEqual(askedLists(d.start()), [states]);
  d.drop(1);
  openOn(w, d, long.ref);
  const first = d.connect(60_000, w.s.wire.items.length);
  assert.deepEqual([gets(first).length, asked(first).includes(gone.state.position)], [4, false]);
  const since = w.s.wire.items.length;
  deletes(w, [gone.ref]);
  const fx = d.push(since, 60_000);
  d.link.saveCopy(true); // its headers go
  assert.equal(has([...fx, ...d.serve(first, 60_000)], "states"), true);
});

test("what the relay refuses of the first fill keeps no count waiting, and the next launch asks it again", () => {
  const w = world();
  const done = finished(w);
  const d = device(w);
  let fx = d.start();
  let states = false;
  for (let i = 0; i < 20 && gets(fx).length; i++) {
    const todo = fx;
    fx = answers(d, w, todo, states ? 1 : 0, 0);
    states ||= has(fx, "states");
    assert.deepEqual(comes(fx)?.channels ?? [], []);
  }
  assert.equal(states, true);
  d.link.saveCopy(true);
  const a = next(w, { ...d, first: [], from: w.s.wire.items.length });
  assert.deepEqual(asked(a.online()), [done.position, done.answer.position]);
});

test("an own message sent before the stop is read back at the next launch, and nothing is sent before [model copy rule 6]", () => {
  const w = world();
  const open = talked(w);
  const d = saved(w);
  const sent = d.link.send(w.s.channel, { ...head("text"), thread: open.ref, content: "hi" }, 2);
  assert.ok(typeof sent === "object");
  const out = d.settle(sent.effects, 2);
  const submit = sentFrames(out).find((f) => f.type === "submit");
  assert.ok(submit?.type === "submit");
  const position = w.s.wire.put(4, { signed: submit.signed, sig: submit.sig });
  const a = next(w, d);
  const first = a.online();
  assert.deepEqual(asked(first), [position]);
  const isSubmit = (f: { type: string }) => f.type === "submit";
  assert.equal(sentFrames(first).some(isSubmit), false);
  const all = a.serve(first);
  assert.equal(sentFrames(all).some(isSubmit), false);
  assert.deepEqual(a.outWrites.at(-1)?.channels.flatMap((c) => c.items) ?? [], []);
  assert.equal(toldAt(all).includes(position), true);
});

test("a save waits for the outbox's write, and for enough to save unless the app stops [local copy design 6]", () => {
  const w = world();
  const open = talked(w);
  const d = saved(w);
  const writes = () => d.disk.changes.length;
  const before = writes();
  const since = w.s.wire.items.length;
  w.say({ thread: open.ref });
  d.push(since);
  d.link.saveCopy();
  assert.equal(writes(), before, "one item is not enough");
  d.hold(true);
  const sent = d.link.send(w.s.channel, { ...head("text"), thread: open.ref, content: "hi" }, 2);
  assert.ok(typeof sent === "object");
  d.settle(sent.effects, 2);
  d.link.saveCopy(true);
  assert.equal(writes(), before, "the outbox is written first");
  d.hold(false);
  d.answer(true, 2);
  d.link.saveCopy(true);
  assert.ok(writes() > before);
  const mid = writes();
  const from = w.s.wire.items.length;
  for (let i = 0; i < SAVE_EVERY; i++) w.say({ thread: open.ref });
  d.push(from, 3);
  d.link.saveCopy();
  assert.ok(writes() > mid, "and enough saves by itself");
});

for (const [size, threads] of [
  ["few messages", 1],
  ["more than a save at a rest takes", 70],
] as const)
  test(`a device with no copy keeps its whole first load, saving after each event as the app does, of ${size} [local copy design 6]`, () => {
    const w = world();
    const done = Array.from({ length: threads }, () => finished(w));
    const open = talked(w);
    assert.equal(w.s.wire.items.length > SAVE_EVERY, threads > 1);
    const d = device(w);
    const all = d.start();
    d.link.saveCopy();
    for (let owed = gets(all); owed.length; ) {
      const fx = d.give(answer(w, owed.shift() as (typeof owed)[number]), 1);
      owed.push(...gets(fx));
      d.link.saveCopy();
    }
    const a = next(w, { ...d, first: all, from: w.s.wire.items.length });
    const shown = toldAt(a.offline());
    // Page by page as long as the copy has one to give.
    for (let more = shown; more.length && a.link.floor(w.s.channel) > 0; shown.push(...more))
      more = toldAt(pageOn(w, a).fx);
    const wanted = [...done.flatMap(positionsOf), ...open.all];
    assert.deepEqual(
      wanted.filter((p) => !shown.includes(p)),
      [],
    );
  });

test("a device with no copy writes nothing before the channel names came, even as the app leaves the screen [local copy design 6]", () => {
  const w = world();
  w.put(
    w.s.alice.first,
    w.s.channel,
    w.epoch,
    head("channel-name"),
    [],
    encodeName("channel-name", "work"),
  );
  for (let i = 0; i < 70; i++) finished(w);
  assert.ok(w.s.wire.items.length > SAVE_EVERY);
  const d = device(w);
  const all = d.start();
  const writes = () => d.disk.changes.filter((c) => c.startsWith("write")).length;
  d.link.saveCopy();
  d.link.saveCopy(true);
  assert.equal(writes(), 0, "its asks on their way");
  for (let owed = gets(all); owed.length; ) {
    const fx = d.give(answer(w, owed.shift() as (typeof owed)[number]), 1);
    owed.push(...gets(fx));
  }
  d.link.saveCopy(true);
  assert.ok(writes() > 0);
  const a = next(w, { ...d, first: all, from: w.s.wire.items.length });
  const names = a.offline().flatMap((e) => (e.do === "names" ? e.names.map((n) => n.name) : []));
  assert.ok(names.includes("work"), "the copy has the channel's name");
});

test("a thread whose file is lost comes whole from the relay: shown when it is not `Done`, and by a page alone when it is [local copy design 5]", () => {
  const w = world();
  const done = finished(w);
  const open = talked(w);
  const d = saved(w);
  for (const name of d.disk.threads()) d.disk.files.delete(name);
  const a = next(w, d);
  const first = a.online();
  assert.equal(at(first, "states"), -1, "not all is on the screens");
  assert.deepEqual(sorted(asked(first)), [...positionsOf(done), ...open.all]);
  const all = a.serve(first);
  assert.deepEqual(toldAt(all), open.all);
  assert.equal(has(all, "states"), true);
  assert.deepEqual(asked(all).length, 5, "nothing is asked twice");
  const page = pageOn(w, a);
  assert.deepEqual(gets(page.fx), []);
  assert.deepEqual(toldAt(page.fx), positionsOf(done));
});

for (const [what, since] of [
  ["a thread closed elsewhere", (w: World) => finished(w).answer.position],
  ["a text between people", (w: World) => w.say().position],
  ["a thread not `Done`", (w: World) => talked(w).answer.position],
] as [string, (w: World) => number][])
  test(`what came while the app was closed moves no floor up before the start set is answered: ${what} [local copy design 7 and 11]`, () => {
    const w = world();
    const done = finished(w);
    talked(w);
    const text = w.say();
    const d = saved(w);
    const last = since(w);
    const a = next(w, d);
    const drawn = [text.position + 1, text.position + 1];
    a.offline();
    assert.deepEqual(floorsOf(w, a), drawn);
    pageOn(w, a, 0);
    assert.deepEqual(floorsOf(w, a), [0, 0], "the copy is on the screens to its first message");
    const b = next(w, d);
    const pass: number[][] = [];
    const first = b.online((frames) => {
      pass.push(floorsOf(w, b));
      return frames;
    });
    assert.deepEqual([...pass, floorsOf(w, b)], [drawn, drawn], "its headers are there");
    const all = b.serve(first);
    const told = toldAt(all).includes(last);
    const open = what === "a text between people" ? last + 1 : text.position + 1;
    assert.deepEqual(floorsOf(w, b), told ? drawn : [last + 1, open], "a page is to bring it");
    if (!told) assert.ok(toldAt(pageOn(w, b).fx).includes(last), "from the copy, at once");
    b.serve(pageOn(w, b, 2).fx, 2);
    assert.deepEqual(floorsOf(w, b), [0, 0]);
    assert.ok(done.position < last);
  });

test("the states are told after a launch that lacks a message of a thread not `Done`, beside threads that left the copy", () => {
  const w = world();
  const old = talkedAt(w, NOW - KEEP - 1);
  const open = talked(w);
  const d = saved(w);
  const reply = w.say({ thread: open.ref });
  // The next run reads that there is a reply and stops before the relay gives it.
  const b = next(w, d);
  b.online();
  b.link.saveCopy(true);
  const c = next(w, { ...b, ...after(d, b), from: w.s.wire.items.length, first: [] });
  const first = c.online();
  assert.equal(has(first, "states"), false, "not all is on the screens");
  const all = c.serve(first);
  assert.deepEqual(toldAt(all), [...open.all, reply.position]);
  assert.equal(has(all, "states"), true);
  assert.equal(asked(all).includes(old.state.position), false, "it is known to be `Done`");
});

test("the states are told after the relay refused a thread that came back to the copy, and then gave it", () => {
  const w = world();
  const old = talkedAt(w, NOW - KEEP - 1);
  const d = saved(w);
  const reply = w.say({ thread: old.ref });
  const fresh = finished(w);
  const a = next(w, d);
  const all = a.online();
  let refused = 0;
  for (let fx: AppEffect[] = all; gets(fx).length; all.push(...fx))
    fx = gets(fx).flatMap((g) => {
      const whole = g.positions.some((p) => p.position === old.position) && refused < 2;
      if (whole) refused++;
      return a.give(answer(w, g, whole ? 1 : 0), 0);
    });
  assert.equal(refused, 2);
  assert.equal(
    all.filter((e) => e.do === "states").length,
    2,
    "at the launch, and once it is given",
  );
  // Its state could not be read, so it was open to the owner as one of a first start is.
  assert.deepEqual(toldAt(all), sorted([...positionsOf(old), reply.position]));
  assert.ok(fresh.position > reply.position);
});

test("a thread of controls alone is neither shown nor asked from a copy, and holds no floor, but in the Panels channel [local copy design 3]", () => {
  const w = world();
  const ask = w.say({ ...head("control"), to: w.s.bot.id });
  const start = w.bot("started", { re: ask.ref, thread: ask.ref });
  const said = w.bot("control-answer", { closes: true, re: start.ref, thread: ask.ref });
  const d = saved(w);
  assert.deepEqual(toldAt(d.first), []);
  assert.equal(d.link.floor(w.s.channel), 0);
  const a = next(w, d);
  const fx = a.online();
  assert.deepEqual([gets(fx), toldAt(fx)], [[], []]);
  inHome(w, "sidebar", writeItem("sidebar", { sections: [], panels: toHex(w.s.channel) }));
  const b = next(w, saved(w));
  assert.deepEqual(gets(b.online()), [], "not at the launch");
  const page = b.serve(pageOn(w, b).fx, 1);
  assert.deepEqual(toldAt(page), [ask.position, start.position, said.position]);
});

test("a launch waits for a thread a bot's new state names working before it says what a rest settles [thread fetch review 10]", () => {
  const w = world();
  const done = finished(w);
  const d = saved(w);
  const state = w.state(working(done.ref));
  const a = next(w, d);
  const first = a.online();
  assert.deepEqual(asked(first), [state]);
  const all = a.serve(first);
  assert.deepEqual(toldAt(all).slice(0, 3), positionsOf(done), "from the copy");
});

test("a thread that left the copy and comes back with a reply is asked whole, and shown when it is not `Done` [thread fetch review 10]", () => {
  const w = world();
  const old = talkedAt(w, NOW - KEEP - 1);
  const shut = talkedAt(w, NOW - KEEP - 1);
  const d = saved(w);
  const reply = w.say({ thread: old.ref });
  const active = stateField(w, w.s.alice.first, old.ref, "active");
  const other = w.say({ thread: shut.ref });
  const a = next(w, d);
  const first = a.online();
  const whole = [...positionsOf(old), reply.position, active.position];
  const rest = [...positionsOf(shut), other.position];
  assert.deepEqual(sorted(asked(first)), sorted([...whole, ...rest]));
  assert.deepEqual(toldAt(a.serve(first)), sorted(whole));
});

test("a live reply to a thread that left the copy is shown with the whole of its thread", () => {
  const w = world();
  const old = talkedAt(w, NOW - KEEP - 1);
  const a = next(w, saved(w));
  a.serve(a.online());
  const since = w.s.wire.items.length;
  const reply = w.say({ thread: old.ref });
  const fx = a.serve(a.push(since), 1);
  assert.deepEqual(toldAt(fx), [...positionsOf(old), reply.position]);
});

/** A thread `Done` whose turn wrote a step, which the copy does not keep, and a reply of it. */
function doneWithStep(w: World) {
  const root = w.prompt();
  const thread = root.ref;
  const start = w.bot("started", { re: root.ref, thread });
  const line = w.bot("line", { re: start.ref, thread });
  const change = w.bot("line-change", { closes: true, re: line.ref, thread });
  const end = w.bot("closing", { closes: true, re: start.ref, thread });
  const reply = w.say({ thread });
  const state = closed(w, thread);
  const all = [root, start, line, change, end, reply, state].map((m) => m.position);
  return { ...root, change, reply, all };
}

test("a live deletion in a thread the screens do not have asks it for the copy alone [local copy design 9]", () => {
  const w = world();
  const done = doneWithStep(w);
  const a = next(w, saved(w));
  assert.deepEqual(toldAt(a.serve(a.online())), []);
  const since = w.s.wire.items.length;
  deletes(w, [done.reply.ref]);
  const fx = a.push(since);
  assert.deepEqual(askedLists(fx), [done.all], "its record needs all of it");
  const then = a.serve(fx, 1);
  assert.deepEqual([toldAt(then), has(then, "coming")], [[], false]);
  const page = pageOn(w, a, 2);
  const kept = done.all.filter((p) => ![done.reply, done.change].some((m) => m.position === p));
  assert.deepEqual([toldAt(page.fx), gets(page.fx)], [kept, []], "the copy has it");
});

test("a live reply beside a deletion in a thread the screens do not have is shown with the whole of its thread", () => {
  const w = world();
  const done = doneWithStep(w);
  const a = next(w, saved(w));
  a.serve(a.online());
  const since = w.s.wire.items.length;
  deletes(w, [done.reply.ref]);
  const reply = w.say({ thread: done.ref });
  const then = a.serve(a.push(since), 1);
  const left = done.all.filter((p) => p !== done.reply.position);
  assert.deepEqual(toldAt(then), [...left, reply.position]);
});

for (const [what, put] of [
  ["a title", (w: World, thread: Reference) => void w.bot("title", { thread })],
  [
    "a reply deleted too",
    (w: World, thread: Reference) => {
      const reply = w.say({ thread });
      deletes(w, [reply.ref], fill(61, 16));
    },
  ],
  [
    "a state that leaves it `Done`",
    (w: World, thread: Reference) => void stateField(w, w.s.alice.first, thread, "done"),
  ],
] as [string, (w: World, thread: Reference) => void][])
  test(`${what} held beside a live deletion in a thread the screens do not have leaves it asked for the copy alone [local copy design 9]`, () => {
    const w = world();
    const done = doneWithStep(w);
    const a = next(w, saved(w));
    a.serve(a.online());
    const since = w.s.wire.items.length;
    deletes(w, [done.reply.ref]);
    put(w, done.ref);
    const fx = a.push(since);
    assert.equal(askedLists(fx).length, 1);
    const then = a.serve(fx, 1);
    assert.deepEqual([toldAt(then), has(then, "coming")], [[], false]);
  });

test("a state that opens again a thread the screens do not have, beside a live deletion in it, shows the whole of it", () => {
  const w = world();
  const done = doneWithStep(w);
  const a = next(w, saved(w));
  a.serve(a.online());
  const since = w.s.wire.items.length;
  deletes(w, [done.reply.ref]);
  const state = stateField(w, w.s.alice.first, done.ref, "active");
  const then = a.serve(a.push(since), 1);
  const gone = [done.reply, done.change].map((m) => m.position);
  assert.deepEqual(
    toldAt(then).filter((p) => !gone.includes(p)),
    [...done.all.filter((p) => !gone.includes(p)), state.position],
  );
  assert.deepEqual(comes(then)?.channels ?? [], []);
});

test("a live deletion in a thread the relay refused to the screens asks it for them again", () => {
  const w = world();
  const open = atWork(w);
  const reply = w.say({ thread: open.ref });
  const d = saved(w);
  for (const name of d.disk.threads()) d.disk.files.delete(name);
  const a = next(w, d);
  for (let fx = a.online(); gets(fx).length; ) fx = answers(a, w, fx, 1, 0);
  const since = w.s.wire.items.length;
  deletes(w, [reply.ref]);
  const then = a.serve(a.push(since), 1);
  assert.deepEqual(toldAt(then), open.all);
  assert.deepEqual(comes(then)?.channels, []);
});

test("what the relay refused of a launch is asked again once it restarts, and shown only where its thread is", () => {
  const w = world();
  const done = finished(w);
  const open = talked(w);
  const d = saved(w);
  const quiet = w.say({ thread: done.ref });
  const reply = w.say({ thread: open.ref });
  const a = next(w, d);
  // Of the start, and of the fill behind it.
  for (let fx = a.online(); gets(fx).length; ) fx = answers(a, w, fx, 1, 0);
  a.drop(5);
  w.s.wire.incarnation = fill(8, 16);
  const again = a.connect(60_000, w.s.wire.items.length);
  assert.deepEqual(asked(again), [quiet.position, reply.position]);
  assert.deepEqual(toldAt(a.serve(again, 60_000)), [reply.position]);
});

test("what the relay refused beside a message deleted since is asked again once it restarts [local copy design 4]", () => {
  const w = world();
  const done = finished(w);
  const open = talked(w);
  const d = saved(w);
  const gone = w.say({ thread: done.ref });
  const reply = w.say({ thread: open.ref });
  const a = next(w, d);
  for (let fx = a.online(); gets(fx).length; ) fx = answers(a, w, fx, 1, 0);
  const since = w.s.wire.items.length;
  deletes(w, [gone.ref]);
  a.serve(a.push(since), 1);
  a.link.saveCopy(true); // its header goes
  a.drop(5);
  w.s.wire.incarnation = fill(8, 16);
  const again = a.connect(60_000, w.s.wire.items.length);
  assert.deepEqual(askedLists(again), [[reply.position]]);
  const then = a.serve(again, 60_000);
  assert.deepEqual(toldAt(then), [reply.position]);
  assert.deepEqual(comes(then)?.channels, []);
});

test("a thread asked for the copy alone and refused is waited for by no count, and stays the copy's when it is asked again [local copy design 6]", () => {
  const w = world();
  const text = w.say();
  talked(w);
  const d = saved(w);
  for (const name of d.disk.threads()) d.disk.files.delete(name);
  const a = next(w, d);
  const all = a.online();
  let refused = 0;
  for (let fx: AppEffect[] = all; gets(fx).length; all.push(...fx))
    fx = gets(fx).flatMap((g) => {
      const whole = g.positions.some((p) => p.position === text.position);
      if (whole) refused++;
      return a.give(answer(w, g, whole ? 1 : 0), 0);
    });
  assert.equal(refused, 2, "once more, by itself");
  assert.deepEqual(comes(all), { do: "coming", all: false, channels: [] });
  const since = w.s.wire.items.length;
  const other = w.say();
  const fx = a.push(since);
  assert.deepEqual(asked(fx), [text.position], "the next rest asks it again");
  const then = a.serve(fx, 1);
  assert.deepEqual(toldAt(then), [other.position]);
  assert.equal(has(then, "coming"), false);
  const page = pageOn(w, a, 2);
  assert.deepEqual([toldAt(page.fx), gets(page.fx)], [[text.position], []], "the copy has it");
});

test("a live reply to a thread the relay refused to the copy asks it for the screens", () => {
  const w = world();
  const text = w.say();
  talked(w);
  const d = saved(w);
  for (const name of d.disk.threads()) d.disk.files.delete(name);
  const a = next(w, d);
  for (let fx = a.online(); gets(fx).length; )
    fx = gets(fx).flatMap((g) => {
      const whole = g.positions.some((p) => p.position === text.position);
      return a.give(answer(w, g, whole ? 1 : 0), 0);
    });
  const since = w.s.wire.items.length;
  const reply = w.say({ thread: text.ref });
  assert.deepEqual(toldAt(a.serve(a.push(since), 1)), [text.position, reply.position]);
});

test("a reply written while a relay started again, in a thread being asked for the copy alone, is shown with the whole of its thread", () => {
  const w = world();
  const text = w.say();
  talked(w);
  const d = saved(w);
  for (const name of d.disk.threads()) d.disk.files.delete(name);
  const a = next(w, d);
  let fx = a.online();
  while (!askedLists(fx).some((list) => list.includes(text.position))) {
    assert.ok(gets(fx).length, "the text is asked");
    fx = answers(a, w, fx, 0, 0);
  }
  a.drop(5);
  const from = w.s.wire.items.length;
  const reply = w.say({ thread: text.ref });
  w.s.wire.incarnation = fill(8, 16);
  const then = a.serve(a.connect(60_000, from), 60_000);
  const shown = [text.position, reply.position];
  assert.deepEqual(
    toldAt(then).filter((p) => shown.includes(p)),
    shown,
  );
  assert.deepEqual(comes(then)?.channels, []);
});

test("a push registration is judged once the space is read to its end, and not on a name of the copy [iPhone push design 6]", () => {
  const w = world();
  const keyed = { noteKey: () => fill(9) };
  const registration = (token: number) =>
    ({
      token: fill(token),
      environment: "production",
      topic: "io.example.app",
      key: fill(9),
    }) as const;
  inHome(w, "device", encodeName("device", "Phone"));
  talked(w);
  const d = saved(w, keyed);
  // Changed by this device after its last save, in a run the system ended.
  inHome(w, "device", encodeName("device", "Renamed", registration(3)));
  const a = next(w, d, keyed);
  const first = a.online();
  const rests = (e: AppEffect) => e.do === "deliver" && e.out.do === "rest";
  assert.equal(first.some(rests), true);
  assert.equal(a.link.loaded, true);
  assert.equal(a.link.pushState(), undefined, "its name may be an old one");
  assert.equal(has(first, "settled"), false);
  const then = a.serve(first).slice(first.length);
  assert.equal(then.some(rests), false);
  assert.equal(then.filter((e) => e.do === "settled").length, 1, "what says to judge it");
  assert.deepEqual(a.link.pushState()?.registration, registration(3));
  const made = a.link.setPush(registration(4), 1);
  assert.ok(typeof made === "object");
  a.settle(made.effects, 1);
  const names = a.outWrites.at(-1)?.names ?? [];
  assert.deepEqual(
    names.map((n) => readName("device", n.content)),
    [{ ok: true, value: "Renamed" }],
  );
});

test("a start with no copy says `settled` once, after its `loaded`", () => {
  const w = world();
  talked(w);
  const fx = device(w).launch();
  assert.deepEqual([loads(fx).length, fx.filter((e) => e.do === "settled").length], [1, 1]);
  assert.ok(at(fx, "loaded") < at(fx, "settled"));
  assert.ok(at(fx, "settled") < at(fx, "states"));
});

test("`settled` comes after what was written since the copy, and also where the relay refuses it", () => {
  for (const refused of [false, true]) {
    const w = world();
    const d = saved(w);
    const fresh = talked(w);
    const a = next(w, d);
    const fx: AppEffect[] = [];
    for (let todo = gets(a.online()); todo.length && !has(fx, "settled"); ) {
      const [get, ...rest] = todo as [(typeof todo)[number], ...typeof todo];
      const given = a.give(answer(w, get, refused ? 1 : 0), 0);
      fx.push(...given);
      todo = [...rest, ...gets(given)];
    }
    assert.equal(has(fx, "settled"), true);
    assert.deepEqual(toldAt(fx), refused ? [] : fresh.all);
    const last = fx.findLastIndex((e) => e.do === "deliver" && e.out.do === "message");
    assert.ok(last < at(fx, "settled"));
  }
});

test("a copy that cannot be read now is left as it is, and the start is today's [local copy design 5]", () => {
  const w = world();
  const done = finished(w);
  const open = talked(w);
  const d = saved(w);
  const disk = d.disk.clone();
  disk.broken = true;
  const a = device(w, disk, d);
  const fx = a.launch();
  assert.deepEqual(toldAt(fx), open.all);
  assert.equal(asked(fx).includes(done.position), false, "nothing is asked for it");
  a.link.saveCopy(true);
  disk.broken = false;
  assert.deepEqual(disk.files, d.disk.files);
});

/** A `Done` thread whose turn wrote a step: `talk` is what the copy gives of it, `steps` what the relay alone has whole. */
function stepped(w: World) {
  const root = w.prompt();
  const start = w.bot("started", { re: root.ref, thread: root.ref });
  const line = w.bot("line", { re: start.ref, thread: root.ref });
  const change = w.bot("line-change", { closes: true, re: line.ref, thread: root.ref });
  const end = w.bot("closing", { closes: true, re: start.ref, thread: root.ref });
  const state = closed(w, root.ref);
  const talk = [root, start, line, end, state].map((m) => m.position);
  return { ...root, line, change, talk, all: sorted([...talk, change.position]) };
}

test("a thread of the copy opened while not on the screens is drawn at once, then asked whole, and the rest of its steps drawn in its place [local copy design 7]", () => {
  const w = world();
  const t = stepped(w);
  finished(w);
  const a = next(w, saved(w));
  a.serve(a.online());
  const before = floorsOf(w, a);
  const { page, fx } = openOn(w, a, t.ref);
  assert.deepEqual(toldAt(fx), t.talk, "before any answer");
  assert.deepEqual(
    views(fx).map((v) => v.alone),
    [undefined, undefined, true, undefined, undefined],
  );
  assert.deepEqual(askedLists(fx), [t.all]);
  assert.deepEqual(pages(fx), []);
  assert.equal(has(fx, "coming"), false);
  assert.deepEqual(floorsOf(w, a), before);
  const done = a.serve(fx, 1).slice(fx.length);
  assert.deepEqual(
    views(done).map((v) => [v.position, v.alone, v.again]),
    [
      [t.position, undefined, true],
      [t.line.position, undefined, true],
      [t.change.position, undefined, false],
    ],
  );
  assert.deepEqual(pages(done), [{ page, done: true, root: t.ref }]);
  assert.deepEqual(floorsOf(w, a), before);
  const again = openOn(w, a, t.ref, 2);
  assert.deepEqual([toldAt(again.fx), gets(again.fx)], [[], []], "the relay gave it whole");
});

test("with no relay a thread opened shows the copy's conversation, and its steps once there is one [local copy design 7 and 11]", () => {
  const w = world();
  const t = stepped(w);
  finished(w);
  const d = saved(w);
  const a = next(w, d);
  const start = a.offline();
  const before = floorsOf(w, a);
  const { page, fx } = openOn(w, a, t.ref, 0);
  assert.deepEqual(toldAt(fx), t.talk);
  assert.deepEqual([sentFrames(fx), pages(fx)], [[], []], "the ask waits");
  assert.deepEqual(floorsOf(w, a), before);
  assert.deepEqual(a.link.drop(w.s.channel), [], "what is being asked stays");
  const dial = start.find((e) => e.do === "dial");
  assert.ok(dial?.do === "dial");
  a.settle(a.link.closed(dial.conn, 1), 1);
  const on = a.connect(60_000, d.from);
  assert.deepEqual(askedLists(on), [t.all]);
  const done = a.serve(on, 60_000);
  assert.deepEqual(toldAt(done), [t.position, t.line.position, t.change.position]);
  assert.deepEqual(pages(done), [{ page, done: true, root: t.ref }]);
});

test("a thread opened that the copy has whole asks the relay for nothing, and one it lacks waits for the relay", () => {
  const w = world();
  const old = talkedAt(w, NOW - KEEP - 1);
  const t = finished(w);
  const a = next(w, saved(w));
  a.offline();
  const whole = openOn(w, a, t.ref, 0);
  assert.deepEqual(toldAt(whole.fx), positionsOf(t));
  assert.deepEqual(pages(whole.fx), [{ page: whole.page, done: true, root: t.ref }]);
  const gone = openOn(w, a, old.ref, 0);
  assert.deepEqual([toldAt(gone.fx), pages(gone.fx)], [[], []]);
});

test("a thread drawn from the copy whose answer is not what was read is a fault, and nothing of the answer is shown [local copy design 10]", () => {
  const w = world();
  const t = stepped(w);
  const other = w.bot("line-change", { closes: true, re: t.line.ref, thread: t.ref });
  const a = next(w, saved(w));
  a.serve(a.online());
  const { fx } = openOn(w, a, t.ref);
  const { items } = w.s.wire;
  items[t.change.position] = items[other.position] as (typeof items)[number];
  const done = a.serve(fx, 1).slice(fx.length);
  const isFault = (e: AppEffect) => e.do === "deliver" && e.out.do === "fault";
  assert.equal(done.some(isFault), true);
  assert.deepEqual(toldAt(done), []);
});

test("a thread drawn from the copy that the relay refuses stays as it is drawn, moves no floor up, and is asked again when opened again", () => {
  const w = world();
  const t = stepped(w);
  finished(w);
  const a = next(w, saved(w));
  a.serve(a.online());
  const before = floorsOf(w, a);
  const first = openOn(w, a, t.ref);
  const refused = answers(a, w, answers(a, w, first.fx, 1), 1); // asked once more, by itself
  assert.deepEqual(toldAt(refused), []);
  assert.deepEqual(pages(refused), [{ page: first.page, done: false, root: t.ref }]);
  assert.deepEqual(floorsOf(w, a), before);
  const second = openOn(w, a, t.ref, 2);
  assert.deepEqual(toldAt(second.fx), [], "it is on the screens");
  const done = a.serve(second.fx, 2);
  assert.deepEqual(toldAt(done), [t.position, t.line.position, t.change.position]);
  assert.deepEqual(comes(done), { do: "coming", all: false, channels: [] });
});

for (const live of ["a reply", "a field"])
  test(`a thread drawn from the copy that the relay refuses is still on the screens: ${live} that comes live is told at once`, () => {
    const w = world();
    const t = stepped(w);
    const a = next(w, saved(w));
    a.serve(a.online());
    const first = openOn(w, a, t.ref);
    answers(a, w, answers(a, w, first.fx, 1), 1);
    const before = floorsOf(w, a);
    const since = w.s.wire.items.length;
    const put = live === "a reply" ? w.say({ thread: t.ref }) : closed(w, t.ref);
    assert.deepEqual(toldAt(a.push(since)), [put.position]);
    assert.deepEqual(floorsOf(w, a), before);
  });

test("a message deleted is not in a thread drawn from the copy, and a live one joins it before the relay's answer", () => {
  const w = world();
  const t = stepped(w);
  const extra = w.say({ thread: t.ref });
  const a = next(w, saved(w));
  a.serve(a.online());
  const made = a.link.deleteMessages(w.s.channel, [extra.ref], 1);
  assert.ok(typeof made === "object");
  a.settle(made.effects, 1);
  const { fx } = openOn(w, a, t.ref);
  assert.deepEqual(toldAt(fx), t.talk);
  const since = w.s.wire.items.length;
  const live = w.say({ thread: t.ref });
  const pushed = a.push(since);
  const done = a.serve(fx, 1).slice(fx.length);
  assert.deepEqual(sorted(toldAt([...pushed, ...done])), [
    t.position,
    t.line.position,
    t.change.position,
    live.position,
  ]);
});

/** What a run told the screens, in the end: the messages they hold, by position. */
function held(fx: AppEffect[]): Map<number, MessageView> {
  const on = new Map<number, MessageView>();
  for (const e of fx) {
    if (e.do !== "deliver") continue;
    if (e.out.do === "message") on.set(e.out.position, e.out);
    if (e.out.do !== "deletion") continue;
    const gone = new Set(e.out.covered.map((c) => toHex(c.name)));
    for (const [p, v] of on) if (gone.has(toHex(v.name))) on.delete(p);
  }
  return on;
}

/**
 * Of those, all but what the relay alone has of a thread that is over, the changes of its steps and the pieces a closing message holds the
 * text of, and but the newest state of the bot, since the copy gives the one before it too.
 */
function shown(on: Map<number, MessageView>): number[] {
  const all = [...on.values()];
  const places = (row: RowName) => all.filter((v) => rowOf(v) === row).map((v) => v.position);
  const states = places("channel");
  const turn = (v: MessageView) => v.re && toHex(v.re.name);
  const ended = new Set(all.filter((v) => rowOf(v) === "closing").map(turn));
  const pieces = all.filter((v) => rowOf(v) === "piece" && ended.has(turn(v)));
  const less = new Set([
    ...states.filter((p) => p !== Math.max(...states)),
    ...places("line-change"),
    ...pieces.map((v) => v.position),
  ]);
  return sorted([...on.keys()].filter((p) => !less.has(p)));
}

/** And each step of them: whether it is the copy's alone, and where its changes are. */
function stepsOf(on: Map<number, MessageView>): Map<number, { alone: boolean; changes: number[] }> {
  const changes = [...on.values()].filter((v) => rowOf(v) === "line-change");
  const of = (line: MessageView) =>
    changes.filter((v) => v.re && toHex(v.re.name) === toHex(line.name)).map((v) => v.position);
  const lines = [...on.values()].filter((v) => rowOf(v) === "line");
  return new Map(
    lines.map((v) => [v.position, { alone: v.alone === true, changes: sorted(of(v)) }]),
  );
}

/** A few numbers from `seed`, the same each time. */
const drawnFrom = (seed: number) => {
  let x = seed * 2654435761 + 1;
  return (n: number) => {
    x = (Math.imul(x ^ (x >>> 15), 2246822519) + 0x6d2b79f5) >>> 0;
    return (x >>> 8) % n;
  };
};

test("a launch from the copy ends with the screens as a start from nothing has them, whatever came before and since [model copy rule 1]", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const w = world();
    const pick = drawnFrom(seed);
    let deletions = 0;
    type Put = ReturnType<World["say"]>;
    const threads: { ref: Reference; last: Put; start?: Put; line?: Put }[] = [];
    const act = () => {
      const t = threads[pick(Math.max(threads.length, 1))];
      const kind = t ? pick(13) : 0;
      if (!t || kind === 0) {
        const made = talked(w);
        threads.push({ ref: made.ref, last: made });
      } else if (kind === 1) {
        const made = atWork(w);
        threads.push({ ref: made.ref, last: made.piece, start: made.start, line: made.line });
      } else if (kind === 9 && t.start) {
        t.line = w.bot("line", { re: t.start.ref, thread: t.ref });
      } else if (kind === 10 && t.line) {
        w.bot("line-change", { closes: pick(2) === 0, re: t.line.ref, thread: t.ref });
      } else if (kind === 11 && t.start) {
        t.last = w.bot("closing", { closes: true, re: t.start.ref, thread: t.ref });
        delete t.start;
      } else if (kind === 12) {
        t.start = w.bot("started", { re: w.prompt({ thread: t.ref }).ref, thread: t.ref });
      } else if (kind === 2) closed(w, t.ref);
      else if (kind === 3) stateField(w, w.s.alice.first, t.ref, "active");
      else if (kind === 4) deletes(w, [t.last.ref], fill(100 + deletions++, 16));
      else if (kind === 5) w.say();
      else if (kind === 6) w.state(working(t.ref));
      else t.last = w.say({ thread: t.ref });
    };
    for (let i = pick(14); i >= 0; i--) act();
    const d = saved(w);
    for (let i = pick(10); i > 0; i--) act();
    const end = (a: ReturnType<typeof device>, fx: AppEffect[]) => {
      const start = held(fx);
      const all = [...fx];
      for (let at = 1; a.link.floor(w.s.channel) > 0 && at < 20; at++)
        all.push(...a.serve(pageOn(w, a, at).fx, at));
      const paged = held(all);
      for (const { ref } of threads) {
        const r = a.link.page(w.s.channel, 20, ref);
        if (typeof r === "object") all.push(...a.serve(a.settle(r.effects, 20), 20));
        else assert.equal(r, "bad-input", "nothing of it is left");
      }
      return { start, paged, opened: held(all), floor: a.link.floor(w.s.channel) };
    };
    const a = next(w, d);
    const b = device(w);
    const [copied, fresh] = [end(a, a.serve(a.online())), end(b, b.launch())];
    // A thread closed meanwhile was drawn before the relay said so.
    const drawn = shown(copied.start);
    const lacking = shown(fresh.start).filter((p) => !drawn.includes(p));
    assert.deepEqual(lacking, [], `seed ${seed}`);
    assert.deepEqual(
      [shown(copied.paged), copied.floor],
      [shown(fresh.paged), fresh.floor],
      `seed ${seed}`,
    );
    // A step says no state, or the one its changes give it.
    const known = stepsOf(fresh.opened);
    for (const on of [copied.start, copied.paged])
      for (const [p, step] of stepsOf(on))
        if (!step.alone) assert.deepEqual(step, known.get(p), `seed ${seed}, step ${p}`);
    assert.deepEqual(stepsOf(copied.opened), known, `seed ${seed}`);
    const all = (on: Map<number, MessageView>) =>
      sorted([...on.values()].filter((v) => rowOf(v) !== "channel").map((v) => v.position));
    assert.deepEqual(all(copied.opened), all(fresh.opened), `seed ${seed}`);
    assert.ok(
      [...known.values()].every((step) => !step.alone),
      `seed ${seed}`,
    );
  }
});
