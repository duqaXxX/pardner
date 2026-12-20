/**
 * What a page adds to the history: its requests are promises of the host, which can be refused, answer late, or answer
 * after the link started over or the store stopped (plan 2.2 and 3), and a window opened late hears the link's replay (plan 2.7).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Reading } from "../../../desktop/host-interface.ts";
import { DONE_ROWS } from "../../../desktop/pages/shared/reading/history.ts";
import { startReading } from "../../../desktop/pages/shared/reading/store.ts";
import { threadState } from "../../../desktop/pages/shared/reading/thread.ts";
import { fakeLink } from "./fake-link.ts";
import { stillHeld } from "./heap.ts";
import {
  ARRIVED,
  CHANNEL,
  channelKey,
  delivered,
  pageEvent,
  promptThread,
  provide,
  type Rig,
  ref,
  rig,
  row,
  SECOND,
  settle,
  THIRD,
  threadKey,
} from "./history-rig.ts";

const KEY = channelKey(CHANNEL);
const ALL = [CHANNEL, SECOND, THIRD];

/**
 * The board pages `CHANNEL`, whose `Done` is not ticked, past its first page (two pages of ten rows give the rows wanted): its first
 * page ends at 90, and leaving the board drops it.
 */
async function boardPaged(r: Rig): Promise<void> {
  provide(r, [CHANNEL], { perDone: 1 });
  r.history.wantDone(DONE_ROWS);
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 2);
}

/** Everything the screens can tell the history, one step after the other, until `over` says so. */
async function everything(r: Rig, over: () => boolean = () => false): Promise<void> {
  provide(r, ALL, { perDone: 4 });
  // A thread holds its first message after a few pages, so that its load ends.
  r.source.script = (key) => [10, key.length > 64 && r.source.floorAt(key) <= 80];
  const steps = [
    () => r.history.show(CHANNEL),
    () => r.history.open(threadKey(50)),
    () => r.history.showBoard(),
    () => r.history.wantDone(20),
    () => r.history.open(threadKey(51)),
    () => r.history.show(SECOND),
    () => void r.history.loadThread(CHANNEL, ref(52)),
    () => r.history.scrolledToTop(channelKey(SECOND)),
    () => r.history.open(undefined),
    () => r.history.show(undefined),
  ];
  for (const step of steps) {
    if (over()) return;
    step();
    await settle();
  }
}

/** How many requests `everything` sends when nothing cuts it. */
async function requests(): Promise<number> {
  const r = rig();
  await everything(r);
  return r.source.sent;
}

test("after stop() nothing is asked or written, whichever request was in flight", async () => {
  const total = await requests();
  assert.ok(total > 40, `${total}`);
  for (let at = 1; at <= total; at++) {
    const r = rig();
    let stopped: unknown;
    r.source.onRequest = () => {
      if (r.source.sent !== at) return;
      r.store.stop();
      stopped = r.store.snapshot();
    };
    await everything(r);
    await settle();
    assert.equal(r.source.sent, at, `stopped at request ${at}`);
    assert.equal(r.store.snapshot(), stopped, `stopped at request ${at}`);
  }
});

test("a restart ends what the old connection was doing, whichever request was in flight", async () => {
  const total = await requests();
  for (let at = 1; at <= total; at++) {
    const r = rig();
    let cut: number | undefined;
    r.store.onValue((event) => {
      if (event.is === "reset") cut = r.source.sent;
    });
    r.source.onRequest = () => {
      if (r.source.sent !== at) return;
      r.source.holdBack = true;
      r.link.reading({ is: "reset" });
    };
    await everything(r, () => cut !== undefined);
    await settle();
    assert.equal(r.source.sent, cut, `reset at request ${at}: nothing is asked after it`);
    const { asking, done, answered, floors, boardAsking } = r.state();
    assert.deepEqual(
      [asking.size, done.size, answered.size, floors.size, boardAsking],
      [0, 0, 0, 0, false],
      `reset at request ${at}`,
    );
  }
});

/** How many times `everything` tells the subscribers when nothing cuts it. */
async function changes(): Promise<number> {
  const r = rig();
  let told = 0;
  r.store.subscribe(() => told++);
  await everything(r);
  return told;
}

test("a subscriber that stops the store, at whichever change, is the last thing the history does", async () => {
  const total = await changes();
  assert.ok(total > 40, `${total}`);
  for (let at = 1; at <= total; at++) {
    const r = rig();
    let told = 0;
    let sent: number | undefined;
    r.store.subscribe(() => {
      if (sent !== undefined || ++told !== at) return;
      sent = r.source.sent;
      r.store.stop();
    });
    await everything(r);
    await settle();
    assert.equal(r.source.sent, sent, `stopped at change ${at}`);
  }
});

test("stop() with a page in flight ends who waits for it, and its late answer changes nothing", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  const loading = r.history.loadThread(CHANNEL, ref(50));
  await settle();
  assert.equal(r.source.held.length, 2);
  r.store.stop();
  assert.equal(await loading, false);
  const snapshot = r.store.snapshot();
  const sent = r.source.sent;
  r.source.release();
  await settle();
  assert.equal(r.source.sent, sent);
  assert.equal(r.store.snapshot(), snapshot);
});

test("after stop() the screens' calls ask nothing and throw nothing", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  r.history.open(threadKey(50));
  await settle();
  r.store.stop();
  const sent = r.source.sent;
  r.history.show(SECOND);
  r.history.showBoard();
  r.history.open(threadKey(51));
  r.history.open(undefined);
  r.history.scrolledToTop(KEY);
  r.history.wantDone(20);
  assert.equal(await r.history.loadThread(CHANNEL, ref(50)), false);
  assert.equal(await r.history.loadChannel(CHANNEL, () => false), false);
  await settle();
  assert.equal(r.source.sent, sent);
});

test("stop() drops the board's inputs, which may hold what the window read", async () => {
  const r = rig();
  const made = () => {
    const inputs = () => ({ channels: [], shownDone: 0, horizonChannel: undefined });
    r.history.setBoard(inputs);
    return new WeakRef(inputs);
  };
  const held = made();
  assert.deepEqual(await stillHeld({ held }), ["held"]);
  r.store.stop();
  assert.deepEqual(await stillHeld({ held }), []);
  const late = made();
  assert.deepEqual(await stillHeld({ late }), [], "none is taken after stop()");
});

// MARK: a request refused, or answered late

test("a floor the router refuses ends the page as not answered, with no page asked", async () => {
  const r = rig();
  r.source.floorRejects = true;
  assert.equal(await r.history.loadChannel(CHANNEL, () => false), false);
  assert.deepEqual(r.source.asked, []);
  assert.equal(r.asking(KEY), false);
});

test("a floor refused after a page ends the page as not answered, but for one that held the first message", async () => {
  for (const done of [false, true]) {
    const r = rig();
    r.source.holdBack = true;
    const loading = r.history.loadChannel(CHANNEL, () => r.rows(CHANNEL) > 0);
    const second = rig();
    second.source.holdBack = true;
    const thread = second.history.loadThread(CHANNEL, ref(50));
    await settle();
    r.source.script = () => [10, done];
    r.source.floorRejects = true;
    // A thread's page reads its floor after it only when more is left, and a channel's while the board does not show too.
    second.source.script = () => [10, done];
    second.source.floorRejects = true;
    r.source.release();
    second.source.release();
    assert.equal(await loading, done, `${done}`);
    assert.equal(await thread, done, `thread ${done}`);
  }
});

test("a done page whose floor the router refuses on the board is still done", async () => {
  const r = rig();
  r.source.script = () => [10, true];
  r.source.holdBack = true;
  provide(r, [CHANNEL]);
  r.history.showBoard();
  const loading = r.history.loadChannel(SECOND, () => r.rows(SECOND) > 0);
  await settle();
  r.source.floorRejects = true;
  r.source.release();
  await settle();
  assert.equal(await loading, true);
  assert.equal(r.holdsFirst(KEY), true);
  assert.equal(r.state().boardAsking, false);
});

test("a late refusal of a page asked before a restart does not end the new one", async () => {
  const r = rig();
  r.source.outcome = "later";
  r.history.open(threadKey(50));
  await settle();
  r.link.reading({ is: "reset" });
  r.link.reading({ is: "loaded" });
  await settle();
  assert.equal(r.source.later.length, 2);
  r.source.later[0]?.();
  await settle();
  assert.equal(r.asking(threadKey(50)), true);
  r.source.later[1]?.();
  await settle();
  assert.equal(r.asking(threadKey(50)), false);
});

test("a page whose effect came before the request was answered is not refused by that answer", async () => {
  const r = rig();
  r.source.outcome = "later";
  r.history.open(threadKey(50));
  await settle();
  r.link.reading(pageEvent(threadKey(50), false));
  await settle();
  r.source.floors.set(CHANNEL + threadKey(50).thread, 40);
  r.history.scrolledToTop(threadKey(50));
  await settle();
  r.source.later[0]?.();
  await settle();
  assert.equal(r.asking(threadKey(50)), true, "the next page is still asked");
});

test("a drop whose floor is refused goes up to the page left, and a refused drop throws nothing", async () => {
  const r = rig();
  await boardPaged(r);
  r.source.floorRejects = true;
  r.history.show(undefined);
  await settle();
  assert.deepEqual(
    r.source.drops.map((d) => d.upTo),
    [90],
  );

  const other = rig();
  await boardPaged(other);
  other.source.dropRejects = true;
  other.history.show(undefined);
  await settle();
  assert.equal(other.source.drops.length, 1);
});

test("a channel shown with Done while its drop reads the floor keeps what leaving the board would have dropped", async () => {
  // A leave alone is not made; with a closed thread in the same drop, it is made up to the channel's own floor, not the first page's.
  for (const [closed, expected] of [
    [false, []],
    [true, [70]],
  ] as const) {
    const r = rig();
    await boardPaged(r);
    r.source.holdBack = true;
    if (closed) {
      r.history.open(threadKey(1)); // its page is in flight: the drops of the close and of the leave wait for it together
      await settle();
      r.history.open(undefined);
    }
    r.source.gateChannel = CHANNEL;
    r.source.gateCountdown = 1;
    r.history.show(undefined);
    r.source.release();
    await settle();
    assert.ok(r.source.gate, "the drop reads the floor");
    r.source.holdBack = false;
    r.history.show(CHANNEL); // its page is answered and its go ends before the floor is read
    await settle();
    r.source.gate?.();
    await settle();
    assert.deepEqual(
      r.source.drops.map((d) => d.upTo),
      expected,
    );
  }
});

test("a thread that waits for the owner is kept by a drop", async () => {
  const r = rig();
  const waiting = await promptThread(r, true, true);
  const held = r.store.snapshot().reading.channels.get(CHANNEL)?.threads.get(CHANNEL);
  assert.equal(held, undefined);
  const thread = [...(r.store.snapshot().reading.channels.get(CHANNEL)?.threads.values() ?? [])][0];
  assert.equal(thread && threadState(thread), "waiting");
  r.history.show(CHANNEL);
  await settle();
  r.history.show(CHANNEL, false);
  await settle();
  assert.deepEqual(r.source.drops[0]?.keep, [waiting]);
});

test("showing what is shown again asks nothing and drops nothing", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  const sent = r.source.sent;
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.source.sent, sent);
  provide(r, [SECOND]);
  r.history.showBoard();
  await settle();
  const onBoard = r.source.sent;
  r.history.showBoard();
  await settle();
  assert.equal(r.source.sent, onBoard);
});

// MARK: what a restart leaves behind

test("the go of the old connection marks no answer and ends no go of the new one", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.source.held = [];
  // All in one task, before the old go runs again.
  r.link.reading({ is: "reset" });
  r.link.reading(delivered(row(CHANNEL, 101)));
  r.link.reading({ is: "loaded" });
  await settle();
  assert.equal(r.state().startEnded, false, "the new first page is not answered");
  r.history.scrolledToTop(KEY);
  r.history.leftTop(KEY);
  r.history.scrolledToTop(KEY);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.equal(r.source.asked.length, 7, "one old page, the new go of three, one more of three");
});

test("a restart asks the shown channel's pages anew", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  r.link.reading({ is: "reset" });
  r.source.floors.set(CHANNEL, 200);
  const asked = r.source.asked.length;
  r.link.reading({ is: "loaded" });
  await settle();
  assert.equal(r.source.asked.length, asked + 3);
});

test("after a restart leaving the board drops below the new first page", async () => {
  const r = rig();
  await boardPaged(r);
  r.link.reading({ is: "reset" });
  r.source.floors.set(CHANNEL, 200);
  r.link.reading({ is: "loaded" });
  await settle();
  r.history.show(undefined);
  await settle();
  assert.deepEqual(
    r.source.drops.map((d) => d.upTo),
    [190],
  );
});

test("a home read across a restart is not the new connection's", async () => {
  const r = rig();
  r.source.holdBack = true;
  provide(r, [CHANNEL], { perDone: 1 });
  r.history.wantDone(DONE_ROWS);
  r.history.showBoard();
  await settle();
  // The floor after the page, both readings', then the board's home, which waits.
  r.source.gateChannel = CHANNEL;
  r.source.gateCountdown = 4;
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.ok(r.source.gate);
  r.link.reading({ is: "reset" });
  r.source.floors.set(CHANNEL, 200);
  r.source.gate?.();
  await settle();
  r.link.reading({ is: "loaded" });
  await settle();
  r.history.show(undefined);
  await settle();
  assert.deepEqual(
    r.source.drops.map((d) => d.upTo),
    [190],
  );
});

test("a go cut while it read the home ends no go of the new connection", async () => {
  const r = rig();
  r.source.gateChannel = CHANNEL;
  r.source.gateCountdown = 5; // the floors around the first page, then the home
  r.history.show(CHANNEL);
  await settle();
  assert.ok(r.source.gate);
  r.source.holdBack = true;
  r.link.reading({ is: "reset" });
  r.link.reading({ is: "loaded" });
  await settle();
  r.source.gate?.();
  await settle();
  r.history.scrolledToTop(KEY);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.equal(r.source.asked.length, 7, "one old page, the new go of three, one more of three");
});

test("a drop of the old connection clears no first message the new one read", async () => {
  const r = rig();
  await boardPaged(r);
  r.source.gateChannel = CHANNEL;
  r.source.gateCountdown = 1;
  r.history.show(undefined);
  await settle();
  assert.ok(r.source.gate, "the drop reads the floor");
  r.link.reading({ is: "reset" });
  r.link.reading({ is: "loaded" });
  r.source.script = () => [10, true];
  assert.equal(await r.history.loadChannel(CHANNEL, () => false), true);
  r.source.gate?.();
  await settle();
  assert.equal(r.holdsFirst(KEY), true);
  assert.equal(r.source.drops.length, 0);
});

test("a restart forgets what the board had paged", async () => {
  const r = rig();
  provide(r, [CHANNEL], { perDone: 1000 });
  r.source.script = () => [10, r.source.asked.length >= 3];
  r.history.showBoard();
  await settle();
  r.source.script = () => [10, true];
  r.link.reading({ is: "reset" });
  r.link.reading({ is: "loaded" });
  await settle();
  r.history.show(SECOND);
  await settle();
  assert.deepEqual(
    r.source.drops.filter((d) => d.channel === CHANNEL),
    [],
    "the new connection read one page of it: nothing lies below its first page",
  );
});

// MARK: orderings of the screens' calls

test("a channel whose first message stayed held asks nothing when it is shown again", async () => {
  const r = rig();
  r.source.script = () => [10, true];
  r.history.show(CHANNEL);
  await settle();
  r.history.show(undefined);
  await settle();
  assert.equal(r.holdsFirst(KEY), true, "its first page held the first message: the drop kept it");
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.source.asked.length, 1);
  assert.equal(r.state().startEnded, true);
});

test("a top row that appears before loaded holds no go back", async () => {
  const r = rig({ loaded: false });
  r.history.show(CHANNEL);
  r.history.scrolledToTop(KEY);
  r.link.reading({ is: "loaded" });
  await settle();
  assert.ok(r.source.asked.length > 0);
});

test("the channel left is no longer answered, and the cover reads the one shown", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  r.source.holdBack = true;
  r.history.show(SECOND);
  assert.deepEqual([...r.state().answered], []);
  assert.equal(r.state().startEnded, false);
});

test("the pages a board go had in flight when the board was left are let go as it ends", async () => {
  const r = rig();
  provide(r, [CHANNEL], { perDone: 1000 });
  r.history.wantDone(20);
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  r.source.release();
  await settle();
  assert.equal(r.source.asked.length, 2, "a page past the first one");
  r.history.show(SECOND);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.deepEqual(
    r.source.drops.filter((d) => d.channel === CHANNEL).map((d) => d.upTo),
    [90],
  );
});

test("a board left during a go drops what it paged once the go ends, all together", async () => {
  const r = rig();
  r.history.setBoard(() => ({
    channels: [CHANNEL, SECOND],
    shownDone: r.source.asked.length < 4 ? 0 : 20,
    horizonChannel: r.source.asked.length < 3 ? CHANNEL : SECOND,
  }));
  r.history.wantDone(20);
  r.source.holdBack = true;
  r.history.showBoard();
  for (let page = 0; page < 3; page++) {
    await settle();
    r.source.release();
  }
  await settle();
  assert.deepEqual(r.source.asked, [CHANNEL, SECOND, CHANNEL, SECOND]);
  r.history.show(THIRD);
  await settle();
  assert.equal(r.source.drops.length, 0);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.deepEqual(r.source.drops.map((d) => d.channel).sort(), [CHANNEL, SECOND]);
});

test("rows wanted while the board is not shown are read when it is shown again", async () => {
  const r = rig();
  provide(r, ALL, { perDone: 4 });
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  r.history.show(undefined);
  r.history.wantDone(20);
  assert.equal(r.source.asked.length, 1, "none off the board");
  r.history.showBoard();
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.equal(r.source.asked.length, 8);
});

test("a drop waits for a thread's page in flight", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.open(threadKey(50));
  await settle();
  r.history.open(threadKey(51));
  await settle();
  assert.equal(r.source.drops.length, 0);
  r.source.release();
  await settle();
  assert.equal(r.source.drops.length, 1);
});

// MARK: what the door skips

test("a page effect of another shape ends nothing", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  const channel = new Uint8Array(32).fill(1);
  const effects = [
    null,
    [],
    {},
    { channel: "01".repeat(32), done: true },
    { channel: new Uint8Array(31), done: true },
    { channel, root: {}, done: true },
    { channel, root: { device: channel }, done: true },
  ];
  for (const value of effects) r.link.reading({ is: "page", value } as Reading);
  assert.equal(r.asking(KEY), true);
  assert.equal(r.holdsFirst(KEY), false);
  // `null` is an absent root, and `done` is the boolean alone.
  r.link.reading({ is: "page", value: { channel, root: null, done: 1 } } as unknown as Reading);
  assert.equal(r.asking(KEY), false);
  assert.equal(r.holdsFirst(KEY), false);
});

test("a thread key that is no reference asks nothing", async () => {
  const r = rig();
  r.history.open({ channel: CHANNEL, thread: "ab" });
  r.history.scrolledToTop({ channel: CHANNEL, thread: "" });
  await settle();
  assert.equal(r.source.sent, 0);
});

// MARK: the window's history

test("a window that asks pages has the history, and one that does not has none", () => {
  const link = fakeLink();
  assert.equal(startReading(link.host, { messages: true, pages: false }).pages, undefined);
  assert.ok(startReading(link.host, { messages: true, pages: true }).pages);
});

// The replay is written as plan 2.7 (d) says the link's log should be (decision 3): no `loaded` after a changed incarnation that followed it.
test("a late window asks at the loaded the replay keeps, as the window that heard everything does", async () => {
  const live = rig();
  live.link.reading(delivered(row(CHANNEL, 99)));
  const changed = delivered({ do: "incarnation", changed: true, first: false });
  live.link.reading(changed);
  const late = rig({ loaded: false });
  late.link.reading({ is: "reset" });
  late.link.reading(delivered(row(CHANNEL, 99)));
  late.link.reading(changed);
  for (const r of [live, late]) {
    r.history.show(CHANNEL);
    await settle();
    assert.equal(r.source.sent, 0, "the start set is asked again: no page yet");
    assert.equal(r.state().startEnded, false);
    r.link.reading({ is: "loaded" });
    r.link.reading(ARRIVED);
    await settle();
    assert.equal(r.state().startEnded, true);
  }
  assert.deepEqual(late.source.asked, live.source.asked);
});
