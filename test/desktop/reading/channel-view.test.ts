/**
 * A channel reads what it shows (channel view paging design, rules V1 to V6): what a return asks and keeps, what a channel that hides
 * `Done` downloads, and what an untick, a relay restart, the board and a search do to the two readings. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RevealRequest } from "../../../app/pages/shared/column/reveal.ts";
import { messageAt } from "../../../app/pages/shared/reading/derived.ts";
import { columnRows, createOpening, drawnRows } from "../../../app/pages/shell/search/opening.ts";
import { writeItem } from "../../../src/protocol/items.ts";
import { open, type Screens, session, settle, shownStates, text } from "./channel-view-rig.ts";
import { bare, type Put, type World, world } from "./whole-threads-world.ts";

const STATE = JSON.parse(
  writeItem("channel", {
    folder: "/w",
    state: "usable",
    defaults: { model: "model-1", effort: "high", mode: "normal" },
    working: [],
  }),
) as unknown;

/** Channel 0 with `done` threads `Done` among them `active` that are not, and bots' states between them; channel 1 with one thread. */
function busy(done = 40, active = 3, states = 120) {
  const w = world();
  const dones: number[] = [];
  const roots: Put[] = [];
  const actives: number[] = [];
  const every = Math.ceil(done / active);
  for (let i = 0; i < done; i++) {
    const root = session(w, 0, 10, "done");
    roots.push(root);
    dones.push(root.position);
    if (i % every === 0 && actives.length < active) actives.push(session(w, 0).position);
    for (let n = 0; n < states / done; n++) w.put(0, w.bot, "channel", STATE);
  }
  session(w, 1);
  return { w, dones, roots, actives };
}

async function started(w: World): Promise<Screens> {
  const a = open(w);
  await a.start();
  return a;
}

const heldOf = (a: Screens, positions: readonly number[]): number =>
  a.timeline(0).filter((p) => positions.includes(p)).length;

for (const ticked of [false, true])
  test(`a return asks no page, drops nothing and draws every row at once, \`Done\` ${ticked ? "ticked" : "hidden"} [V2, V3]`, async () => {
    const { w, dones, actives } = busy();
    const a = await started(w);
    await a.show(0, ticked);
    const before = a.rows(0, ticked);
    const all = [...actives, ...(ticked ? dones : [])].sort((x, y) => x - y);
    assert.deepEqual(before, all.slice(-before.length), "the opening draws the newest rows");
    assert.ok(before.length >= actives.length);
    for (let i = 0; i < 2; i++) {
      await a.show(1, false);
      a.reset();
      a.pages.show(a.c(0), ticked);
      assert.deepEqual(a.rows(0, ticked), before, "every row is drawn at once");
      await settle();
      assert.deepEqual(a.step, { told: 0, asked: 0, dropped: 0 });
      assert.ok(a.history().opened.has(a.viewId(0, ticked)), "no spinner");
      assert.ok(a.history().answered.has(a.c(0)), "the start's cover waits for nothing");
    }
  });

test("with `Done` hidden the opening downloads nothing and draws every thread not `Done` [V1]", async () => {
  const { w, actives } = busy();
  const a = await started(w);
  a.reset();
  await a.show(0);
  assert.equal(a.step.told, 0, "no message is downloaded, the bots' states neither");
  assert.deepEqual(a.rows(0, false), actives);
  assert.ok(a.history().done.has(a.viewId(0, false)), "nothing older is left, so no top row");
});

test("an app that starts on the channel asks no `Done` thread, the states still being read [V1]", async () => {
  const { w, dones, actives } = busy();
  const a = open(w, { manual: true });
  a.pages.show(a.c(0), false);
  a.x.connect();
  while (!a.x.link.loaded) a.x.answer();
  await settle();
  await a.finish(1);
  assert.equal(heldOf(a, dones), 0);
  assert.deepEqual(a.rows(0, false), actives);
});

test("texts between people older than a page are read by scrolling, and a thread not `Done` above them with them [V1]", async () => {
  const w = world();
  const old = session(w, 0).position;
  for (let i = 0; i < 250; i++) text(w, 0);
  session(w, 1);
  const a = await started(w);
  await a.show(0);
  assert.ok(!a.rows(0, false).includes(old), "older than the texts read: absent");
  for (let i = 0; i < 4; i++) await a.scroll(0);
  assert.ok(a.rows(0, false).includes(old));
  assert.equal(a.rows(0, false).length, 251);
});

test("texts read with no key show after the key arrives [V1]", async () => {
  const w = world();
  const kept: number[] = [];
  for (let i = 0; i < 5; i++) session(w, 0, 3, "done");
  kept.push(session(w, 0).position);
  w.lock();
  for (let i = 0; i < 130; i++) kept.push(text(w, 0).position);
  kept.push(session(w, 0).position);
  session(w, 1);
  const a = await started(w);
  await a.show(0);
  for (let i = 0; i < 6; i++) await a.scroll(0);
  a.x.drop(2);
  a.x.unlock(3);
  a.x.connect(600_000, w.s.wire.items.length);
  await a.finish();
  for (let i = 0; i < 6; i++) await a.scroll(0);
  await a.show(1);
  await a.show(0);
  assert.deepEqual(a.rows(0, false), kept);
});

// MARK: unticking

test("unticking `Done` lets every `Done` thread at rest go, and ticking again reads from the newest [V2]", async () => {
  const { w, dones, actives } = busy();
  const a = await started(w);
  await a.show(0, true);
  assert.ok(heldOf(a, dones) > 0);
  await a.show(0, false);
  assert.equal(heldOf(a, dones), 0);
  assert.deepEqual(a.rows(0, false), actives);
  a.reset();
  a.pages.show(a.c(0), true);
  assert.ok(!a.history().opened.has(a.viewId(0, true)), "the spinner of a first opening");
  await settle();
  assert.ok(a.step.asked > 0);
  assert.ok(a.history().opened.has(a.viewId(0, true)));
});

test("the go of the new reading starts when the filter changes during a go [V4]", async () => {
  const { w, dones } = busy();
  const a = await started(w);
  a.pages.show(a.c(0), false);
  // The go of the column without `Done` is on its way.
  a.pages.show(a.c(0), true);
  await settle();
  assert.ok(a.history().opened.has(a.viewId(0, true)), "the column waits for a go that runs");
  assert.ok(heldOf(a, dones) > 0);
});

test("the floors are noted after the drop of an untick [V5]", async () => {
  const { w } = busy();
  const a = await started(w);
  await a.show(0, true);
  await a.show(0, false);
  const channel = (w.channels[0] as World["channels"][number]).id;
  assert.equal(a.history().floors.get(a.viewId(0, true)), a.x.link.floor(channel));
  assert.equal(
    a.history().floors.get(a.viewId(0, false)),
    a.x.link.floor(channel, undefined, true),
  );
});

// MARK: a relay restart

async function restartable(texts = 3) {
  const w = world();
  for (let i = 0; i < texts; i++) text(w, 0);
  session(w, 0, 2, "done");
  const kept = session(w, 0);
  session(w, 0, 2, "done");
  session(w, 1);
  const a = await started(w);
  await a.show(0);
  return { w, a, kept };
}

test("after a relay restart a panel opened and closed takes no text between people [V2, V3]", async () => {
  const { a, kept } = await restartable();
  const before = a.rows(0, false);
  await a.restart(99, 2);
  await a.finish();
  a.pages.open({ channel: a.c(0), thread: a.key(kept) });
  await settle();
  a.pages.open(undefined);
  await settle();
  await a.show(1);
  await a.show(0);
  assert.deepEqual(a.rows(0, false), before);
});

test("a text between people placed while the relay restarts is shown [V3]", async () => {
  const { w, a } = await restartable();
  const before = a.rows(0, false);
  let placed = 0;
  await a.restart(99, 2, () => {
    placed = text(w, 0).position;
  });
  await a.finish();
  assert.deepEqual(a.rows(0, false), [...before, placed]);
});

test("a go that runs when the relay's restart ends is followed by another [V3]", async () => {
  const w = world();
  for (let i = 0; i < 3; i++) text(w, 0);
  session(w, 1);
  const a = open(w, { manual: true });
  await a.start();
  let release = (): void => {};
  a.pages.show(a.c(0), false);
  // The page is asked; the floor read that follows its end waits until the relay is read again.
  await settle();
  a.held.floor = new Promise<void>((resolve) => {
    release = resolve;
  });
  let placed = 0;
  await a.restart(99, 2, () => {
    placed = text(w, 0).position;
  });
  await a.finish();
  a.held.floor = undefined;
  release();
  await a.finish();
  assert.ok(a.rows(0, false).includes(placed), "the text placed meanwhile");
});

test("a channel with older texts still to ask keeps its rows across a relay restart [V3]", async () => {
  const { a } = await restartable(250);
  const before = a.rows(0, false);
  await a.restart(99, 2);
  await a.finish();
  await a.show(1);
  await a.show(0);
  assert.ok(a.rows(0, false).length >= before.length);
});

/** A channel shown with `Done` ticked before the link is `loaded`: what the start set asks, a thread that runs, is not answered. */
async function ticked() {
  const w = world();
  const dones: number[] = [];
  for (let i = 0; i < 40; i++) dones.push(session(w, 0, 10, "done").position);
  w.put(0, w.app, "prompt", { text: "do" }, { to: w.bot.id });
  text(w, 0);
  session(w, 1);
  const a = open(w, { manual: true });
  a.x.connect();
  await settle();
  await a.show(0, true);
  assert.equal(a.history().loaded, false);
  return { w, a, held: () => heldOf(a, dones) };
}

const UNTICKS: [string, (s: Awaited<ReturnType<typeof ticked>>) => Promise<void>][] = [
  ["loaded", async () => {}],
  ["a relay restart, loaded", (s) => s.a.restart(92, 700_000)],
  ["the channel left, loaded", (s) => s.a.show(1)],
  [
    "the board, loaded, the board left",
    async (s) => {
      await s.a.board([0, 1], 0);
    },
  ],
];

for (const [name, then] of UNTICKS)
  test(`an untick before the link is loaded waits for it: ${name} [V2]`, async () => {
    const s = await ticked();
    await s.a.show(0, false);
    await then(s);
    assert.equal(s.a.history().loaded, false);
    assert.equal(s.a.drops.length, 0, "no drop before `loaded`");
    await s.a.finish(1_300_002);
    await s.a.show(0, false);
    await s.a.finish(1_300_003); // the rig answers no get by itself
    assert.equal(s.a.drops.length, 1);
    assert.equal(s.held(), 0);
    assert.equal(s.a.rows(0, false).length, 2);
  });

test("an untick taken back before the link is loaded drops nothing [V2]", async () => {
  const s = await ticked();
  await s.a.show(0, false);
  await s.a.show(0, true);
  await s.a.finish();
  assert.equal(s.a.drops.length, 0);
  assert.ok(s.held() > 0, "the reading with `Done` is read at `loaded`");
  assert.ok(s.a.history().opened.has(s.a.viewId(0, true)));
});

test("an untick held by a page in flight runs after a restart [V2]", async () => {
  const w = world();
  const dones: number[] = [];
  for (let i = 0; i < 40; i++) dones.push(session(w, 0, 10, "done").position);
  session(w, 0);
  session(w, 1);
  const a = await started(w);
  await a.show(0, true);
  a.pages.scrolledToTop({ channel: a.c(0) });
  a.pages.show(a.c(0), false);
  await a.restart(91, 2);
  await a.finish();
  assert.equal(heldOf(a, dones), 0);
});

// MARK: the board

test("with `Done` ticked a board visit keeps what was read [V2]", async () => {
  const w = world();
  for (let i = 0; i < 80; i++) session(w, 0, 10, "done");
  text(w, 0);
  session(w, 1);
  const a = await started(w);
  await a.show(0, true);
  await a.scroll(0);
  const before = a.rows(0, true);
  await a.board([0, 1], 0, 20);
  await a.show(1);
  a.reset();
  await a.show(0, true);
  assert.ok(before.every((p) => a.rows(0, true).includes(p)));
  assert.equal(a.step.asked, 0);
});

test("with `Done` hidden what the board read past the first page goes when it is left [V2]", async () => {
  const w = world();
  for (let i = 0; i < 40; i++) session(w, 0, 10, "done");
  session(w, 0);
  text(w, 0);
  session(w, 1);
  const a = await started(w);
  await a.show(0);
  const before = a.rows(0, false);
  await a.board([0, 1], 0, 20);
  const onBoard = a.timeline(0).length;
  await a.show(0); // straight back: no later leave drops anything, so the board's drop takes this channel too
  assert.ok(a.timeline(0).length < onBoard, `${a.timeline(0).length} of ${onBoard}`);
  assert.deepEqual(a.rows(0, false), before);
});

// MARK: a search

/** An opening of the message at `position` of channel 0, `Done` hidden, wired as `shell/opening.ts` wires it: what the list was asked. */
async function opened(a: Screens, position: number): Promise<RevealRequest[]> {
  const requests: RevealRequest[] = [];
  const channel = a.c(0);
  const held = () => a.store.snapshot().reading.channels.get(channel);
  const reach = (done: boolean) => ({
    floor: a.history().floors.get(a.viewId(0, done)),
    done: a.history().done.has(a.viewId(0, done)),
  });
  const controller = createOpening({
    loadChannel: a.pages.loadChannel,
    column: () => {
      const shown = held();
      return shown ? columnRows(shown, reach(false), shownStates(false), undefined) : [];
    },
    rows: () => {
      const shown = held();
      return shown ? drawnRows(shown, reach(true)) : [];
    },
    floor: () => reach(true).floor,
    shown: () => channel,
    isLatest: () => true,
    isOpen: () => true,
    isListed: () => false,
    onInput: () => () => {},
    reveal: { to: (request) => void requests.push(request), cancel: () => {} },
    thread: {
      load: async () => {},
      way: () => undefined,
      open: () => undefined,
      cancel: () => {},
    },
    clock: { after: () => () => {} },
  });
  const run = controller.run({
    query: "do",
    result: { channel, position, kind: 2, sender: "", name: "" },
    serial: 1,
  } as never);
  await settle();
  await run;
  return requests;
}

test("a result that is the opening of a `Done` thread opens at its own row [V6]", async () => {
  const { w, dones } = busy();
  const a = await started(w);
  await a.show(0);
  const target = dones[3] as number;
  const requests = await opened(a, target);
  const held = a.store.snapshot().reading.channels.get(a.c(0));
  const row = held && messageAt(held, target);
  assert.equal(requests[0]?.root, row?.key);
});

for (const kind of ["a thread not `Done`", "a text between people"])
  test(`a result whose row the column draws asks no page: ${kind} [V6]`, async () => {
    const w = world();
    const old = kind.startsWith("a thread") ? session(w, 0) : text(w, 0);
    for (let i = 0; i < 30; i++) session(w, 0, 60, "done");
    session(w, 0);
    for (let i = 0; i < 30; i++) session(w, 0, 60, "done");
    session(w, 0);
    session(w, 1);
    const a = await started(w);
    await a.show(0);
    assert.ok(a.rows(0, false).includes(old.position));
    a.reset();
    const requests = await opened(a, old.position);
    assert.equal(a.step.asked, 0);
    assert.equal(a.step.told, 0);
    assert.equal(requests[0]?.root, a.key(old));
  });

test("after `Done` was ticked and unticked a result older than the texts read is drawn when the list is sent to it [V6]", async () => {
  const w = world();
  const old = session(w, 0);
  for (let i = 0; i < 250; i++) text(w, 0);
  for (let i = 0; i < 3; i++) session(w, 0, 3, "done");
  session(w, 1);
  const a = await started(w);
  await a.show(0);
  await a.show(0, true);
  await a.show(0);
  const requests = await opened(a, old.position);
  assert.equal(requests[0]?.root, a.key(old));
  assert.ok(a.rows(0, false).includes(old.position));
});

test("a thread set `Active` again on another Mac is drawn, and a return asks no page [V1]", async () => {
  const { w, dones, roots } = busy();
  const a = await started(w);
  await a.show(0);
  a.x.live(() => w.state(0, roots[3] as Put, "active"));
  a.x.all();
  await settle();
  assert.ok(a.rows(0, false).includes(dones[3] as number));
  await a.show(1);
  a.reset();
  await a.show(0);
  assert.equal(a.step.asked, 0);
  assert.ok(a.rows(0, false).includes(dones[3] as number));
});

/** Channel 0 with `texts` texts between people after an older thread: a session set `Done`, or a text. Its later answer is another device's. */
async function older(texts: number, done: boolean) {
  const w = world();
  const old = done ? session(w, 0, 2, "done") : text(w, 0);
  for (let i = 0; i < texts; i++) text(w, 0);
  const a = open(w, { manual: true });
  await a.start();
  const thread = { thread: bare(old) };
  const answered = () =>
    void a.x.live(() =>
      done
        ? w.put(0, w.app, "prompt", { text: "again" }, { to: w.bot.id, ...thread })
        : w.put(0, w.app, "text", { markdown: "an answer" }, thread),
    );
  return { w, a, answered };
}

for (const done of [true, false])
  test(`the first page is drawn with an older thread answered meanwhile, \`Done\` ${done ? "ticked" : "hidden"} [V1]`, async () => {
    const { a, answered } = await older(300, done);
    await a.show(0, done);
    assert.ok(a.x.owed.length > 0, "the page is asked");
    answered();
    a.x.answer(0);
    await settle();
    assert.equal(a.rows(0, done).length, 100, "the older thread is still on its way");
    await a.finish();
    assert.ok(a.rows(0, done).length >= 100);
  });

test("the rows stay drawn while an older thread answered meanwhile is on its way: with the next page in flight, and after it", async () => {
  const { a, answered } = await older(400, false);
  await a.show(0);
  await a.finish();
  const rows = [a.rows(0, false).length];
  a.pages.scrolledToTop({ channel: a.c(0) });
  await settle();
  answered();
  a.x.answer(0);
  await settle();
  rows.push(a.rows(0, false).length);
  await a.finish();
  rows.push(a.rows(0, false).length);
  assert.deepEqual(rows.slice(0, 2), [100, 200]);
  assert.ok((rows[2] as number) >= 200);
});

test("a channel read to its first message says so with an older thread answered meanwhile", async () => {
  const { a, answered } = await older(300, false);
  const loading = a.pages.loadChannel(a.c(0), () => false);
  await settle();
  answered();
  a.x.answer(0);
  await settle();
  for (let i = 0; i < 4; i++) await a.finish();
  assert.equal(await loading, true);
});
