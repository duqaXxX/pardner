/**
 * The column of a channel at a launch from the device's copy with no relay yet (local copy design 5, 7 and 11): a thread the copy should hold
 * and lacks hides nothing of what the device holds, and comes once there is a relay; where a thread left the copy, the column ends. The real
 * link, store and history. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AppCopy } from "../../../src/protocol/app-copy.ts";
import type { AppLinkOptions } from "../../../src/protocol/index.ts";
import type { Platform } from "../../../src/protocol/platform.ts";
import { storedOf } from "../../protocol/app-link-world.ts";
import { Disk } from "../../protocol/copy-rig.ts";
import { platform } from "../../relay/support.ts";
import { open, session, settle, text } from "./channel-view-rig.ts";
import { bare, type Put, type World, world } from "./whole-threads-world.ts";

const NOW = 1_700_000_000_000;
const today: Platform = Object.assign(Object.create(platform), { now: () => NOW });
type View = ReturnType<typeof open>;

/** The runs of one app on one folder: each goes on from what those before it stored. */
function device(w: World) {
  const disk = new Disk();
  const copy: AppLinkOptions["copy"] = (of) => new AppCopy({ ...of, disk });
  const runs: View[] = [];
  return {
    disk,
    run(manual = true): View {
      const writes = runs.flatMap((r) => r.x.rig.writes);
      const link = { copy, ...(writes.length && { stored: storedOf(writes) }) };
      const a = open(w, { manual, on: today, link });
      runs.push(a);
      return a;
    },
  };
}

/** Opens the app on channel 0 with no relay, and scrolls to its top; gives the connection it dialled. */
async function offline(a: View, done: boolean): Promise<number> {
  a.pages.show(a.c(0), done);
  const fx = a.x.take(a.x.rig.settle(a.x.link.start(0), 0));
  await settle();
  await a.scroll(0);
  const dial = fx.find((e) => e.do === "dial");
  assert.ok(dial?.do === "dial");
  return dial.conn;
}

/** The relay there at last: every row drawn stays, the thread missing joins them, and nothing older is left. */
async function online(a: View, conn: number, from: number, done: boolean, rows: number) {
  const before = a.rows(0, done);
  a.x.take(a.x.rig.settle(a.x.link.closed(conn, 1), 1));
  a.x.connect(60_000, from);
  await a.finish(60_001);
  await a.scroll(0);
  await a.finish(60_002);
  const after = a.rows(0, done);
  const gone = before.filter((p) => !after.includes(p));
  assert.deepEqual(gone, []);
  assert.equal(after.length, rows);
  assert.ok(a.history().done.has(a.viewId(0, done)), "nothing older is left");
}

const LEFT: [string, boolean, "done" | undefined, (w: World, last: Put) => void, number][] = [
  ["a new thread of another device", true, undefined, (w) => session(w, 0, 1), 11],
  [
    "a reply in the newest thread",
    true,
    undefined,
    (w, last) => w.put(0, w.app, "text", { markdown: "more" }, { thread: bare(last) }),
    10,
  ],
  ["a text between people, `Done` hidden", false, undefined, (w) => text(w, 0), 11],
  ["a new thread, those below `Done`", true, "done", (w) => session(w, 0, 1), 11],
];
for (const [what, done, state, meanwhile, rows] of LEFT)
  test(`an app left before the relay gave what came while it was closed opens with no relay on all it holds: ${what}`, async () => {
    const w = world();
    let last = session(w, 0, 1, state);
    for (let i = 1; i < 10; i++) last = session(w, 0, 1, state);
    const d = device(w);
    const first = d.run(false);
    await first.start();
    first.x.link.saveCopy(true);
    const from = w.s.wire.items.length;
    meanwhile(w, last);
    const second = d.run();
    second.x.connect(0, from);
    await settle();
    assert.ok(second.x.owed.length, "the relay owes what came");
    second.x.link.saveCopy(true);
    const a = d.run();
    const conn = await offline(a, done);
    assert.ok(a.rows(0, done).length >= 9, `${a.rows(0, done).length} rows`);
    assert.ok(a.step.asked <= 3, `${a.step.asked} pages asked`);
    await online(a, conn, w.s.wire.items.length, done, rows);
  });

const LOST: [string, boolean, "done" | undefined, (w: World) => void][] = [
  ["a `Done` thread, those below `Done`", true, "done", (w) => session(w, 0, 1, "done")],
  ["a `Done` thread, those below open", true, undefined, (w) => session(w, 0, 1, "done")],
  ["an open thread, those below open", true, undefined, (w) => session(w, 0, 1)],
  ["a text between people, `Done` hidden", false, undefined, (w) => text(w, 0)],
  ["a `Done` thread over a page long", true, "done", (w) => session(w, 0, 110, "done")],
  ["one over a page long, those below open", true, undefined, (w) => session(w, 0, 110, "done")],
];
/** A device whose last thread, which `top` wrote over ten as `below`, has lost its file. */
async function withLost(w: World, below: "done" | undefined, top: (w: World) => void) {
  for (let i = 0; i < 10; i++) session(w, 0, 1, below);
  const d = device(w);
  const first = d.run(false);
  await first.start();
  first.x.link.saveCopy(true);
  const names = d.disk.threads();
  first.x.live(() => top(w));
  await first.finish();
  first.x.link.saveCopy(true);
  const [file, ...more] = d.disk.threads().filter((name) => !names.includes(name));
  assert.ok(file && !more.length);
  d.disk.files.delete(file);
  return d;
}

for (const [what, done, below, top] of LOST)
  test(`a launch with no relay draws the threads below one whose file is lost: ${what}`, async () => {
    const w = world();
    const a = (await withLost(w, below, top)).run();
    const conn = await offline(a, done);
    assert.equal(a.rows(0, done).length, 10);
    assert.ok(a.step.asked <= 3, `${a.step.asked} pages asked`);
    await online(a, conn, w.s.wire.items.length, done, 11);
  });

test("a thread the copy lost and the relay refuses leaves the column as it is drawn, never read to its end, and is asked again once at each scroll to the top", async () => {
  const w = world();
  const a = (await withLost(w, "done", (x) => session(x, 0, 1, "done"))).run();
  const conn = await offline(a, true);
  a.x.take(a.x.rig.settle(a.x.link.closed(conn, 1), 1));
  a.x.connect(60_000, w.s.wire.items.length);
  const refuse = async () => {
    for (let n = 0; a.x.owed.length; n++) {
      assert.ok(n < 20, "the asks end");
      a.x.answer(0, 60_001, 1);
      await settle();
    }
  };
  await settle();
  await refuse();
  for (let n = 0; n < 3; n++) {
    a.reset();
    await a.scroll(0);
    await refuse();
    assert.equal(a.step.asked, 1, `scroll ${n}`);
    assert.equal(a.rows(0, true).length, 10);
    assert.ok(!a.history().done.has(a.viewId(0, true)));
  }
  await a.scroll(0);
  await a.finish(60_002);
  assert.equal(a.rows(0, true).length, 11);
  assert.ok(a.history().done.has(a.viewId(0, true)));
});

const DAY = 24 * 60 * 60 * 1000;
/** A session `days` old; `close` marks it `Done`, `since` days ago. */
function aged(w: World, days: number) {
  const time = NOW - days * DAY;
  const root = w.put(0, w.app, "prompt", { text: "do" }, { to: w.bot.id, time });
  const thread = bare(root);
  const turn = bare(w.put(0, w.bot, "started", {}, { re: thread, thread, time }));
  w.put(0, w.bot, "closing", { texts: ["done"] }, { re: turn, thread, time });
  const close = (since = days) => {
    w.put(0, w.app, "state", { state: "done" }, { thread, time: NOW - since * DAY });
    return root;
  };
  return { root, close };
}
const said = (w: World, days: number): Put =>
  w.put(0, w.app, "text", { say: "tell", markdown: "line" }, { time: NOW - days * DAY });
const many = (n: number, make: () => Put): Put[] => Array.from({ length: n }, make);

/** What `write` puts on the relay: the threads that left the copy, and how many rows are above them. */
const ENDS: [string, boolean, (w: World) => { left: Put[]; above: number }][] = [
  [
    "an open session below",
    true,
    (w) => {
      aged(w, 200);
      const left = many(40, () => aged(w, 120).close());
      return { left, above: many(5, () => aged(w, 3).close()).length };
    },
  ],
  [
    "an open session below texts between people, `Done` hidden",
    false,
    (w) => {
      aged(w, 200);
      const left = many(40, () => said(w, 120));
      return { left, above: many(5, () => said(w, 3)).length };
    },
  ],
  [
    "a session below that was marked `Done` this week",
    true,
    (w) => {
      const late = aged(w, 200);
      const left = many(20, () => aged(w, 120).close());
      const above = many(5, () => aged(w, 3).close()).length;
      late.close(2);
      return { left, above };
    },
  ],
  [
    "open sessions below more than a page of them",
    true,
    (w) => {
      many(3, () => aged(w, 200).root);
      const left = many(300, () => aged(w, 120).close());
      return { left, above: many(5, () => aged(w, 3).close()).length };
    },
  ],
];
for (const [what, done, write] of ENDS)
  for (const lost of [false, true])
    test(`with no relay the column ends above the threads that left the copy, whatever older one is open: ${what}, ${lost ? "the connection lost before it answers" : "none since the launch"} [local copy design 11]`, async () => {
      const w = world();
      const { left, above } = write(w);
      const d = device(w);
      const first = d.run(false);
      await first.start();
      await first.finish();
      first.x.link.saveCopy(true);
      const a = d.run();
      const conn = await offline(a, done);
      if (lost) {
        a.x.take(a.x.rig.settle(a.x.link.closed(conn, 1), 1));
        a.x.connect(60_000, w.s.wire.items.length);
        await settle();
        a.x.drop(60_001);
        await settle();
      }
      for (let n = 0; n < 8; n++) await a.scroll(0);
      const rows = a.rows(0, done);
      assert.equal(rows.length, above, "and no silent hole");
      assert.ok(!a.history().done.has(a.viewId(0, done)), "more is left to read");
      assert.ok(rows.every((p) => p > (left.at(-1) as Put).position));
    });
