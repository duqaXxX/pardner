/**
 * The history of a channel and of a thread (`history.ts`), the board's cases apart (`history-board.test.ts`)
 * and the hosted rows (which P4 and P6 test as pages), the channel's load among them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DONE_ROWS, threadHeld } from "../../../app/pages/shared/reading/history.ts";
import { taken } from "./fake-link.ts";
import {
  ARRIVED,
  BOT,
  CHANNEL,
  channelKey,
  delivered,
  ELSEWHERE,
  pageEvent,
  promptThread,
  provide,
  type Rig,
  ref,
  rig,
  row,
  settle,
  threadKey,
} from "./history-rig.ts";

const KEY = channelKey(CHANNEL);
const asks = (r: Rig, key: { channel: string; thread?: string }) =>
  r.source.asked.filter((asked) => asked === key.channel + (key.thread ?? "")).length;
const positions = (r: Rig) =>
  r.store
    .snapshot()
    .reading.channels.get(CHANNEL)
    ?.messages.map((m) => m.position);

// MARK: 5.2, a channel

test("nothing is asked before the start is loaded, and the shown channel asks at loaded", async () => {
  const r = rig({ loaded: false });
  r.history.show(CHANNEL);
  await settle();
  assert.deepEqual(r.source.asked, [], "the link refuses a page before `loaded`");
  r.link.reading({ is: "loaded" });
  await settle();
  assert.ok(r.source.asked.length > 0);
});

test("opening asks pages until the timeline holds 30 rows", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.rows(CHANNEL), 30);
  assert.equal(r.source.asked.length, 3, "a fourth page is not asked once 30 rows are held");
  assert.equal(r.asking(KEY), false);
  assert.equal(r.holdsFirst(KEY), false, "older messages are left");
});

test("opening counts the rows from the floor down, not the old threads held above a gap [thread state 5]", async () => {
  const r = rig();
  const old = Array.from({ length: 40 }, (_, i) => row(CHANNEL, i + 1, { row: "prompt", to: BOT }));
  await taken(r.link, r.store, delivered(...old));
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.source.asked.length, 3, "the channel is read as with no old thread held");
});

test("the floor is noted before a page is answered, so that nothing held below it is drawn meanwhile", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.state().floors.get(CHANNEL), 100);
});

test("who waits for a page another asked goes on only once the floor after it is noted", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  const seen: (number | undefined)[] = [];
  const joined = r.history.loadChannel(CHANNEL, () => {
    seen.push(r.state().floors.get(CHANNEL));
    return seen.length > 1;
  });
  r.source.holdBack = false;
  r.source.release();
  await joined;
  assert.equal(seen[0], 100);
  assert.ok((seen[1] as number) < 100, `${seen[1]}`);
});

test("a page that lands after a refusal ended its ask still has its floor noted", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  // A send refused elsewhere ends every ask in flight; this page lands all the same.
  await taken(r.link, r.store, delivered({ do: "refused" }));
  r.source.release();
  await settle();
  assert.ok(r.source.floorAt(CHANNEL) < 100);
  assert.equal(r.state().floors.get(CHANNEL), r.source.floorAt(CHANNEL));
});

test("opening stops at the channel's first message", async () => {
  const r = rig();
  r.source.script = () => [4, true];
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.source.asked.length, 1);
  assert.equal(r.holdsFirst(KEY), true);
  r.history.scrolledToTop(KEY);
  await settle();
  assert.equal(r.source.asked.length, 1, "nothing is asked once the first message is held");
});

test("a go ends after five pages and the next scroll asks five more", async () => {
  const r = rig();
  r.source.script = () => [1, false];
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.source.asked.length, 5);
  r.history.scrolledToTop(KEY);
  await settle();
  assert.equal(r.source.asked.length, 10);
});

test("a scroll only asks once while a go runs", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.history.scrolledToTop(KEY);
  r.history.scrolledToTop(KEY);
  await settle();
  assert.equal(r.source.asked.length, 1, "a page unanswered is waited for, never asked twice");
});

test("the progress row shows while a page is unanswered and goes with its answer", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.asking(KEY), true);
  r.source.script = () => [10, true];
  r.source.release();
  await settle();
  assert.equal(r.asking(KEY), false);
  assert.equal(r.holdsFirst(KEY), true);
});

test("a page the link refuses ends the go and shows no row for ever", async () => {
  for (const outcome of ["refused", "ended", "rejects"] as const) {
    const r = rig();
    r.source.outcome = outcome;
    r.history.show(CHANNEL);
    await settle();
    assert.equal(r.source.asked.length, 1, `${outcome}: one ask, no loop`);
    assert.equal(r.asking(KEY), false, `${outcome}: the row goes`);
  }
});

test("a page that moves no floor is not asked again", async () => {
  const r = rig();
  r.source.moves = false;
  r.source.script = () => [0, false];
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.source.asked.length, 1);
});

test("leaving the channel before the go ends stops the go", async () => {
  const r = rig();
  r.source.script = () => [1, false];
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.history.show(ELSEWHERE);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.equal(asks(r, KEY), 1);
});

// MARK: 5.1, the cover

test("the cover goes when the first page is answered", async () => {
  const r = rig({ loaded: false });
  r.link.reading(delivered(row(CHANNEL, 99)));
  r.history.show(CHANNEL);
  assert.equal(r.state().startEnded, false, "nothing is read");
  r.link.reading({ is: "loaded" });
  r.link.reading(ARRIVED);
  assert.equal(r.state().startEnded, false, "the shown channel has a page to ask");
  r.source.holdBack = true;
  await settle();
  assert.equal(r.source.asked.length, 1);
  assert.equal(r.state().startEnded, false, "a page asked is not an answer");
  r.source.release();
  await settle();
  assert.equal(r.state().startEnded, true);
});

test("the cover goes at the relay's answer when there is no channel to show", () => {
  const r = rig({ loaded: false });
  r.history.show(undefined);
  assert.equal(r.state().startEnded, false);
  r.link.reading({ is: "loaded" });
  assert.equal(r.state().startEnded, false, "a copy with no channel says nothing of the relay's");
  r.link.reading({ is: "settled" });
  assert.equal(r.state().startEnded, true);
});

test("the cover goes over a copy with no channel when the relay cannot be reached", () => {
  const r = rig({ loaded: false });
  r.link.reading({ is: "loaded" });
  r.link.reading({ is: "unreached" });
  assert.equal(r.state().startEnded, true);
});

test("the cover waits for the first page of a channel the relay brings after a copy with none", async () => {
  const r = rig({ loaded: false });
  r.link.reading({ is: "loaded" });
  r.link.reading(ARRIVED);
  assert.equal(r.state().startEnded, false, "the relay has not answered");
  r.link.reading(delivered(row(CHANNEL, 99)));
  r.link.reading({ is: "settled" });
  assert.equal(r.state().startEnded, false, "its first page is not answered");
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.state().startEnded, true);
});

test("the cover goes when no read will end", () => {
  for (const ending of ["refused", "put-back", "fault", "update-needed"]) {
    const r = rig({ loaded: false });
    r.link.reading(delivered({ do: ending }));
    assert.equal(r.state().startEnded, true, ending);
  }
  const r = rig({ loaded: false });
  r.link.reading({ is: "unreached" });
  assert.equal(r.state().startEnded, true, "the first connection failed");
});

test("the cover waits for a channel not yet shown at loaded", () => {
  const r = rig({ loaded: false });
  r.link.reading(delivered(row(CHANNEL, 99)));
  r.link.reading({ is: "loaded" });
  assert.equal(r.state().startEnded, false);
});

test("the cover follows the channel shown, with nothing else changed", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.state().startEnded, true);
  let told = 0;
  r.store.subscribe(() => told++);
  r.history.showBoard();
  assert.equal(r.state().startEnded, false, "no channel is shown");
  assert.ok(told > 0);
});

test("a first page the link refused still ends the cover", async () => {
  const r = rig({ loaded: false });
  r.link.reading(delivered(row(CHANNEL, 99)));
  r.link.reading({ is: "loaded" });
  r.link.reading(ARRIVED);
  r.source.outcome = "refused";
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.state().startEnded, true);
});

// MARK: a channel's first go, under which its column waits

const opened = (r: Rig) => [...r.state().opened];

test("a channel is opened when its first go ends, not with its first page", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.source.release();
  await settle();
  assert.equal(r.state().answered.has(CHANNEL), true);
  assert.deepEqual(opened(r), [], "10 rows of the 30 a go aims at");
  r.source.release();
  await settle();
  r.source.release();
  await settle();
  assert.deepEqual(opened(r), [CHANNEL]);
});

test("a go that ends at five pages, or on a refused page, opens the channel too", async () => {
  const short = rig();
  short.source.script = () => [1, false];
  short.history.show(CHANNEL);
  await settle();
  assert.deepEqual(opened(short), [CHANNEL]);
  const refused = rig();
  refused.source.outcome = "refused";
  refused.history.show(CHANNEL);
  await settle();
  assert.deepEqual(opened(refused), [CHANNEL]);
});

test("a channel left during its first go is opened only by a go made once it is shown again", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.history.show(ELSEWHERE);
  r.source.release();
  await settle();
  assert.equal(r.state().opened.has(CHANNEL), false, "its go ended off screen");
  r.source.holdBack = false;
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.state().opened.has(CHANNEL), true);
});

test("a channel left and shown again before its page is answered goes on to open", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.history.show(ELSEWHERE);
  r.history.show(CHANNEL);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.deepEqual(opened(r), [CHANNEL]);
});

test("an opened channel stays so when it is left", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  r.history.show(ELSEWHERE);
  await settle();
  r.history.showBoard();
  assert.equal(r.state().opened.has(CHANNEL), true);
});

test("a restart in the first go leaves the channel unopened, and loaded makes the go again", async () => {
  for (const answeredFirst of [false, true]) {
    const r = rig();
    r.source.holdBack = true;
    r.history.show(CHANNEL);
    await settle();
    if (answeredFirst) r.source.release();
    await settle();
    r.link.reading(delivered({ do: "incarnation", changed: true }));
    r.source.held = [];
    r.link.reading(pageEvent(KEY, false));
    await settle();
    assert.deepEqual(opened(r), [], `first page answered: ${answeredFirst}`);
    const asked = r.source.asked.length;
    r.source.holdBack = false;
    r.link.reading({ is: "loaded" });
    await settle();
    assert.ok(r.source.asked.length > asked, `first page answered: ${answeredFirst}`);
    assert.deepEqual(opened(r), [CHANNEL]);
  }
});

test("a reset forgets the opened channels, and the shown one opens again", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  r.link.reading({ is: "reset" });
  assert.deepEqual(opened(r), []);
  r.source.holdBack = true;
  r.link.reading({ is: "loaded" });
  await settle();
  assert.deepEqual(opened(r), [], "a new go, not ended");
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.deepEqual(opened(r), [CHANNEL]);
});

// MARK: 5.5, a relay restart

test("a restart cuts a page and the first page is asked again at loaded", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  // The link tells the page ended with no floor moved, then the restart: loaded is off until the start set is answered again.
  r.link.reading(delivered({ do: "incarnation", changed: true }));
  assert.equal(r.state().loaded, false);
  r.source.held = [];
  r.source.holdBack = false;
  r.link.reading(pageEvent(KEY, false));
  await settle();
  assert.equal(r.source.asked.length, 1, "nothing is asked while the link is not loaded");
  assert.equal(r.state().startEnded, false, "the first page was cut, not answered");
  r.link.reading({ is: "loaded" });
  await settle();
  assert.ok(r.source.asked.length >= 2);
});

test("after a relay restart the shown channel is read again at loaded, and what was read stays", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  const asked = r.source.asked.length;
  const held = positions(r) ?? [];
  r.link.reading(
    delivered({ do: "incarnation", changed: true, first: false }, { do: "rest", first: false }),
  );
  assert.equal(r.source.asked.length, asked, "nothing is asked while the link is not loaded");
  r.link.reading({ is: "loaded" });
  await settle();
  // The column holds its rows already: the go ends on its first page.
  assert.equal(r.source.asked.length, asked + 1);
  assert.ok(held.every((position) => positions(r)?.includes(position)));
  assert.equal(r.state().opened.has(CHANNEL), true);
});

test("after a launch from the copy the channel is read again at the second `loaded`, which cuts a go under way and drops no row", async () => {
  for (const when of ["during the go", "after it"]) {
    const r = rig({ loaded: false });
    r.history.show(CHANNEL);
    r.source.holdBack = when === "during the go";
    r.link.reading({ is: "loaded" }); // the copy's
    await settle();
    const [asked, held] = [r.source.asked.length, positions(r) ?? []];
    r.source.holdBack = false;
    r.link.reading({ is: "loaded" }); // the relay's, with no restart between
    for (const answer of r.source.held.splice(0)) answer();
    await settle();
    assert.ok(r.source.asked.length > asked, when);
    assert.ok(r.rows(CHANNEL) >= 30, when);
    assert.ok(
      held.every((position) => positions(r)?.includes(position)),
      when,
    );
    assert.equal(r.asking(KEY), false, when);
    assert.equal(r.state().opened.has(CHANNEL), true, when);
  }
});

// MARK: 5.4, memory

test("leaving a channel drops nothing, and unticking Done drops what is at rest, sparing the threads that run or wait", async () => {
  const r = rig();
  const running = await promptThread(r, true);
  r.history.show(CHANNEL);
  await settle();
  r.history.show(undefined);
  await settle();
  assert.deepEqual(r.source.drops, []);
  r.history.show(CHANNEL, false);
  await settle();
  assert.deepEqual(r.source.drops, [{ channel: CHANNEL, keep: [running] }]);
});

test("an idle thread is not kept", async () => {
  const r = rig();
  await promptThread(r, false);
  r.source.script = () => [10, true];
  r.history.show(CHANNEL);
  await settle();
  r.history.show(CHANNEL, false);
  await settle();
  assert.deepEqual(r.source.drops[0]?.keep, []);
});

test("the drop of an untick waits for a page in flight", async () => {
  const r = rig();
  r.source.script = () => [40, false];
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.state().answered.has(CHANNEL), true);
  r.source.holdBack = true;
  r.history.scrolledToTop(KEY);
  await settle();
  assert.equal(r.source.held.length, 1);
  r.history.show(CHANNEL, false);
  await settle();
  assert.equal(r.source.drops.length, 0, "a drop is not asked while a page is in flight");
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.equal(r.source.drops.length, 1);
});

test("opening a channel again asks nothing, and ticking Done again after an untick reads it anew", async () => {
  const r = rig();
  r.source.script = () => [30, false];
  r.history.show(CHANNEL);
  await settle();
  r.history.show(undefined);
  await settle();
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.source.asked.length, 1);
  r.history.show(CHANNEL, false);
  await settle();
  assert.equal(asks(r, { channel: CHANNEL, thread: "open" }), 1, "the reading without Done");
  r.history.show(CHANNEL, true);
  await settle();
  assert.equal(asks(r, KEY), 2);
  assert.equal(r.holdsFirst(KEY), false);
});

test("unticking Done clears the first-message flag of the reading with it", async () => {
  const r = rig();
  r.source.script = () => [10, true];
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.holdsFirst(KEY), true);
  r.history.show(CHANNEL, false);
  await settle();
  assert.equal(r.holdsFirst(KEY), false);
});

test("a dropped event takes the messages out of the model", () => {
  const r = rig();
  r.link.reading(delivered(row(CHANNEL, 10), row(CHANNEL, 11)));
  r.link.reading({
    is: "dropped",
    value: {
      channel: new Uint8Array(32).fill(1),
      gone: [{ device: new Uint8Array(32).fill(2), name: new Uint8Array(16).fill(10) }],
    },
  });
  assert.deepEqual(positions(r), [11]);
});

test("a root the drop does not name keeps its row under its held members", () => {
  const r = rig();
  r.link.reading(
    delivered(row(CHANNEL, 10), row(CHANNEL, 150), row(CHANNEL, 200, { thread: ref(10) })),
  );
  assert.deepEqual(r.store.snapshot().reading.channels.get(CHANNEL)?.timeline, [10, 150]);
  r.link.reading({
    is: "dropped",
    value: {
      channel: new Uint8Array(32).fill(1),
      gone: [{ device: new Uint8Array(32).fill(2), name: new Uint8Array(16).fill(150) }],
    },
  });
  assert.deepEqual(r.store.snapshot().reading.channels.get(CHANNEL)?.timeline, [10]);
});

// MARK: 5.3, a thread

test("opening a thread asks its one page, which brings the whole of it", async () => {
  const r = rig();
  r.source.script = () => [10, true];
  r.history.show(CHANNEL);
  await settle();
  const key = threadKey(50);
  r.history.open(key);
  await settle();
  assert.equal(asks(r, key), 1);
  assert.equal(r.holdsFirst(key), true);
  r.history.open(key);
  await settle();
  assert.equal(asks(r, key), 1);
});

test("closing a thread drops its pages below the channel's floor and spares what runs or waits", async () => {
  const r = rig();
  r.source.script = () => [10, true];
  const running = await promptThread(r, true);
  const key = threadKey(120);
  r.history.show(CHANNEL);
  await settle();
  r.history.open(key);
  await settle();
  assert.equal(r.source.drops.length, 0);
  assert.equal(r.holdsFirst(key), true);
  r.history.open(undefined);
  await settle();
  assert.deepEqual(r.source.drops, [{ channel: CHANNEL, upTo: 90, keep: [running] }]);
  assert.equal(r.holdsFirst(KEY), true, "the channel's floor did not move");
  assert.equal(r.holdsFirst(key), false, "the thread's pages are dropped with it");
});

test("a thread opened before loaded asks at loaded", async () => {
  const r = rig({ loaded: false });
  r.history.show(CHANNEL);
  r.history.open(threadKey(50));
  r.link.reading({ is: "loaded" });
  await settle();
  assert.ok(asks(r, threadKey(50)) > 0);
});

test("opening the thread that is open asks nothing and drops nothing", async () => {
  const r = rig();
  r.source.script = () => [10, false];
  r.history.open(threadKey(50));
  await settle();
  r.history.open(threadKey(50));
  await settle();
  assert.equal(asks(r, threadKey(50)), 1);
  assert.equal(r.source.drops.length, 0);
});

// MARK: 5.3, loading a thread for its deletion

test("loadThread loads the thread down to its root before it says yes", async () => {
  const r = rig();
  let pages = 0;
  r.source.script = () => [10, ++pages === 3];
  assert.equal(await r.history.loadThread(CHANNEL, ref(50)), true);
  assert.equal(asks(r, threadKey(50)), 3);
});

test("loadThread says no for a thread that cannot be loaded", async () => {
  const r = rig();
  r.source.outcome = "refused";
  assert.equal(await r.history.loadThread(CHANNEL, ref(50)), false);
});

// MARK: opening a thread of a search result or of a window's row

test("a thread is there to open as soon as the screens hold it, whatever its page waits for [local copy design 7]", async () => {
  const r = rig();
  r.source.holdBack = true; // with no connection the relay answers no page
  let there = false;
  const waiting = threadHeld(r.store, CHANNEL, ref(120)).then(() => {
    there = true;
  });
  await settle();
  assert.equal(asks(r, threadKey(120)), 1);
  assert.equal(there, false, "nothing of it is held");
  await promptThread(r, false); // the copy draws it
  await waiting;
  assert.equal(r.asking(threadKey(120)), true, "and its page still waits");
  await threadHeld(r.store, CHANNEL, ref(120));
  assert.equal(asks(r, threadKey(120)), 1, "one that is held asks nothing");
});

test("a thread that no page can bring is waited for no more: its page ends without it, is refused, or the link starts over", async () => {
  const ends: ((r: Rig) => void)[] = [
    (r) => r.source.release(),
    (r) => r.link.reading({ is: "reset" }),
  ];
  for (const end of ends) {
    const r = rig();
    r.source.script = () => [10, true];
    r.source.holdBack = true;
    const waiting = threadHeld(r.store, CHANNEL, ref(50));
    await settle();
    end(r);
    await waiting;
  }
  const refused = rig();
  refused.source.outcome = "refused";
  await threadHeld(refused.store, CHANNEL, ref(50));
});

// MARK: the model's events

test("a reset starts from nothing", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  r.link.reading({ is: "reset" });
  const { loaded, answered, done, asking } = r.state();
  assert.deepEqual([loaded, answered.size, done.size, asking.size], [false, 0, 0, 0]);
});

test("a reset ends a page a waiter is still waiting for", async () => {
  const r = rig();
  r.source.holdBack = true;
  const loading = r.history.loadThread(CHANNEL, ref(50));
  await settle();
  assert.equal(r.source.asked.length, 1);
  r.link.reading({ is: "reset" });
  assert.equal(await loading, false);
});

// MARK: a drop held back, a connection that ends, a first page answered late

test("a drop deferred by a go does not run once Done is ticked again", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.history.show(CHANNEL, false);
  r.history.show(CHANNEL, true);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.deepEqual(r.source.drops, []);
});

/**
 * The board pages `CHANNEL`, whose Done is not ticked, past its first page, and is left while the floor read of the drop it then asks
 * waits (`r.source.gate`).
 */
async function boardLeft(): Promise<Rig> {
  const r = rig();
  r.source.script = () => [10, r.source.asked.length >= 2];
  provide(r, [CHANNEL], { perDone: 1000 });
  r.history.wantDone(DONE_ROWS);
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 2);
  r.source.gateChannel = CHANNEL;
  r.source.gateCountdown = 1;
  r.history.show(ELSEWHERE);
  await settle();
  assert.ok(r.source.gate, "the drop reads the floor");
  return r;
}
const dropsOf = (r: Rig) => r.source.drops.filter((d) => d.channel === CHANNEL);

test("a drop that read its floor is not sent once Done is ticked meanwhile", async () => {
  const r = await boardLeft();
  r.history.show(CHANNEL);
  await settle();
  r.source.gate?.();
  await settle();
  assert.deepEqual(dropsOf(r), [], "the drop was taken back");
});

test("a leave held back by a page asked while it read the floor runs when the page ends", async () => {
  const r = await boardLeft();
  r.source.script = () => [10, true];
  r.source.holdBack = true;
  const loading = r.history.loadChannel(CHANNEL, () => false);
  // The channel's first message is held by the board's last page: a page of its thread keeps it busy.
  r.history.open(threadKey(50));
  await settle();
  r.source.gate?.();
  await settle();
  assert.deepEqual(dropsOf(r), []);
  r.source.release();
  await loading;
  await settle();
  assert.deepEqual(dropsOf(r), [{ channel: CHANNEL, upTo: 90, keep: [ref(50)] }]);
});

test("a closed thread's drop held back by a go started while it read the floor runs when the go ends", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  r.history.open(threadKey(50));
  await settle();
  r.source.holdBack = true;
  r.history.open(undefined);
  r.history.scrolledToTop(KEY);
  await settle();
  assert.deepEqual(r.source.drops, []);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  // The go's three pages moved the floor from 70 to 40: the drop reads it then.
  assert.deepEqual(r.source.drops, [{ channel: CHANNEL, upTo: 40, keep: [] }]);
});

test("the thread open in the panel is kept by a deferred drop", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.history.open(threadKey(50));
  await settle();
  r.history.open(threadKey(51)); // another thread is clicked: the first closes
  await settle();
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.ok(r.source.drops.length > 0, "the deferred drop ran");
  for (const drop of r.source.drops) assert.deepEqual(drop.keep, [ref(51)]);
});

test("a closed thread with none open after it keeps nothing for the panel", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  r.history.open(threadKey(50));
  await settle();
  r.history.open(undefined);
  await settle();
  assert.equal(r.source.drops.length, 1);
  assert.deepEqual(r.source.drops[0]?.keep, []);
});

test("a connection that ends for good releases the pages in flight", async () => {
  for (const ending of ["refused", "put-back", "fault", "update-needed"]) {
    const r = rig();
    r.source.holdBack = true;
    let loaded: boolean | undefined;
    void r.history.loadThread(CHANNEL, ref(50)).then((value) => {
      loaded = value;
    });
    await settle();
    r.link.reading(delivered({ do: ending }));
    await settle();
    assert.equal(r.asking(threadKey(50)), false, `${ending}: the progress row goes`);
    assert.equal(loaded, false, `${ending}: the deletion does not wait for ever`);
  }
});

test("a first page answered after leaving is kept", async () => {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.history.show(ELSEWHERE);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.deepEqual(r.source.drops, []);
});

// MARK: a scroll to the top during a go

async function scrolledDuringGo(then: (r: Rig) => void): Promise<Rig> {
  const r = rig();
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.history.scrolledToTop(KEY);
  then(r);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  return r;
}

test("a scroll to the top during a go starts one more go when it ends", async () => {
  const r = await scrolledDuringGo(() => {});
  assert.equal(r.source.asked.length, 6, "three pages open the channel, one go asks three more");
});

test("a scroll to the top during a go is forgotten when the row left", async () => {
  const r = await scrolledDuringGo((r) => r.history.leftTop(KEY));
  assert.equal(r.source.asked.length, 3);
});

test("a scroll to the top during a go is forgotten when the channel was left", async () => {
  const r = await scrolledDuringGo((r) => r.history.show(undefined));
  assert.equal(asks(r, KEY), 1);
});

// MARK: a go that adds no row

/** The channel shown with its top row on screen before the start is answered, its pages adding no row until `pages` were asked. */
async function atTop(pages: number, before: (r: Rig) => void): Promise<Rig> {
  const r = rig({ loaded: false });
  r.source.script = () => [0, r.source.asked.length >= pages];
  before(r);
  r.history.show(CHANNEL);
  r.link.reading({ is: "loaded" });
  await settle();
  return r;
}

test("a go that adds no row is followed by another while the top row is on screen", async () => {
  const r = await atTop(12, (r) => r.history.scrolledToTop(KEY));
  assert.equal(r.holdsFirst(KEY), true);
  assert.equal(r.source.asked.length, 12, "two goes of five pages and one of two");
});

test("a go that adds no row is the one go when the top row is not on screen", async () => {
  const r = await atTop(12, () => {});
  assert.equal(r.source.asked.length, 5);
});

test("a page that moves no floor with the top row on screen is asked once", async () => {
  const r = await atTop(12, (r) => {
    r.source.moves = false;
    r.history.scrolledToTop(KEY);
  });
  assert.equal(r.source.asked.length, 1);
});

test("a go that reached its goal on new rows is not followed by another on its own", async () => {
  const r = rig({ loaded: false });
  r.history.scrolledToTop(KEY);
  r.history.show(CHANNEL);
  r.link.reading({ is: "loaded" });
  await settle();
  assert.equal(r.source.asked.length, 3);
});

test("the top row stays on screen when the new instance appears before the old one goes", async () => {
  const r = await atTop(7, (r) => {
    r.history.scrolledToTop(KEY);
    r.history.scrolledToTop(KEY);
    r.history.leftTop(KEY);
  });
  assert.equal(r.holdsFirst(KEY), true);
  assert.equal(r.source.asked.length, 7);
});

// MARK: loading a channel

/** Pages of `CHANNEL`, newest first. */
function paged(pages: [number, boolean][], options?: { loaded: boolean }): Rig {
  const r = rig(options);
  r.source.script = () => pages.shift() ?? [1, true];
  return r;
}

test("loadChannel asks pages until the first message is held", async () => {
  const r = paged([
    [10, false],
    [10, false],
    [5, true],
  ]);
  assert.equal(await r.history.loadChannel(CHANNEL, () => false), true);
  assert.equal(r.source.asked.length, 3);
  assert.equal(r.holdsFirst(KEY), true);
});

test("loadChannel asks no further page once the question is settled", async () => {
  const r = paged([
    [10, false],
    [10, false],
  ]);
  assert.equal(await r.history.loadChannel(CHANNEL, () => r.rows(CHANNEL) >= 10), true);
  assert.equal(r.source.asked.length, 1);
});

test("loadChannel asks nothing for a channel already settled", async () => {
  const r = paged([]);
  assert.equal(await r.history.loadChannel(CHANNEL, () => true), true);
  assert.equal(r.source.asked.length, 0);
});

test("loadChannel asks nothing more for a channel whose first message is held", async () => {
  const r = paged([[3, true]]);
  await r.history.loadChannel(CHANNEL, () => false);
  assert.equal(await r.history.loadChannel(CHANNEL, () => false), true);
  assert.equal(r.source.asked.length, 1);
});

test("loadChannel fails on a page the link refuses, and before the start set is read", async () => {
  const refused = paged([]);
  refused.source.outcome = "refused";
  assert.equal(await refused.history.loadChannel(CHANNEL, () => false), false);
  const early = paged([], { loaded: false });
  assert.equal(await early.history.loadChannel(CHANNEL, () => false), false);
  assert.equal(early.source.sent, 0);
});
