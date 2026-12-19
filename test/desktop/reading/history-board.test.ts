/**
 * The history's board goes (`history.ts`): the board's cases (sessions board design, 4.3). The board's
 * inputs are stand-ins of what the board's own model builds (`history-rig.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type BoardInputs, DONE_ROWS } from "../../../desktop/pages/shared/reading/history.ts";
import type { Hex } from "../../../desktop/pages/shared/reading/ids.ts";
import {
  CHANNEL,
  channelKey,
  delivered,
  ELSEWHERE,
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

const ALL = [CHANNEL, SECOND, THIRD];
const asks = (r: Rig, key: string) => r.source.asked.filter((asked) => asked === key).length;
const holdsAll = (r: Rig, channels: string[] = ALL) =>
  channels.every((channel) => r.holdsFirst(channelKey(channel)));

/** Shows the board with every answer held, lets `during` act, then lets everything go. */
async function heldBoard(r: Rig, during: () => void): Promise<void> {
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 1);
  during();
  r.source.holdBack = false;
  r.source.release();
  await settle();
}

test("with Done folded the board go reads the first pages alone", async () => {
  const r = rig();
  provide(r, ALL);
  r.history.showBoard();
  assert.equal(r.state().boardAsking, true);
  await settle();
  assert.deepEqual(r.source.asked, ALL);
  assert.equal(r.state().boardAsking, false);
  await settle();
  assert.equal(r.source.asked.length, 3);
});

test("with Done open the board go pages the horizon channel until it holds the rows wanted", async () => {
  const r = rig();
  const inputs = provide(r, ALL, { perDone: 5 }); // 2 done rows a page: the go of eight pages ends at 16
  r.history.wantDone(DONE_ROWS);
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 10, "the go of eight pages, then one of two");
  assert.ok(inputs().shownDone >= DONE_ROWS);
  assert.equal(r.state().boardAsking, false);
  await settle();
  assert.equal(r.source.asked.length, 10);
});

test("the board go goes on until the history has no more when it holds fewer done rows than wanted", async () => {
  const r = rig();
  r.source.script = () => [10, r.source.asked.length >= 12];
  const inputs = provide(r, ALL, { perDone: 100 });
  r.history.wantDone(DONE_ROWS);
  r.history.showBoard();
  await settle();
  assert.equal(holdsAll(r), true);
  assert.equal(r.state().boardAsking, false);
  assert.ok(inputs().shownDone < DONE_ROWS, "precondition: not reached");
  const asked = r.source.asked.length;
  assert.ok(asked > 8);
  await settle();
  assert.equal(r.source.asked.length, asked);
});

test("the board go does not go on after a page nothing answered", async () => {
  const r = rig();
  r.source.moves = false;
  provide(r, ALL, { perDone: 4 });
  r.history.wantDone(DONE_ROWS);
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 1);
  assert.equal(r.state().boardAsking, false);
});

test("leaving the board ends the goes", async () => {
  const r = rig();
  provide(r, ALL, { perDone: 4 });
  r.history.wantDone(DONE_ROWS);
  await heldBoard(r, () => r.history.show(SECOND));
  assert.equal(r.state().boardAsking, false);
  assert.ok(r.source.asked.length < 8, `${r.source.asked.length} pages`);
  const asked = r.source.asked.length;
  await settle();
  assert.equal(r.source.asked.length, asked);
});

test("a restart ends the goes of the old connection, and the rows wanted are asked of the new one", async () => {
  const r = rig();
  provide(r, ALL, { perDone: 4 });
  r.history.wantDone(DONE_ROWS);
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  r.link.reading({ is: "reset" });
  r.source.held = [];
  r.source.holdBack = false;
  await settle();
  assert.equal(r.source.asked.length, 1, "the go the restart cut asks nothing more");
  r.link.reading({ is: "loaded" });
  await settle();
  assert.ok(r.source.asked.length > 4, `${r.source.asked.length} pages`);
});

test("boardHasMore changes when the last page lands, and the subscribers are told", async () => {
  const r = rig();
  // The first messages of two channels are held by their first pages, the second's by the sixth page asked: the last of the board.
  r.source.script = (key) => [10, key !== SECOND || r.source.asked.length >= 6];
  provide(r, ALL, { perDone: 100 });
  r.history.wantDone(DONE_ROWS);
  assert.equal(r.history.boardHasMore(undefined, [CHANNEL]), true);
  assert.equal(r.history.boardHasMore(CHANNEL, []), true, "a horizon channel has its next page");
  r.source.holdBack = true;
  r.history.showBoard();
  for (let page = 1; page <= 5; page++) {
    await settle();
    assert.equal(r.source.held.length, 1);
    r.source.release();
  }
  await settle();
  assert.equal(r.source.asked.length, 6);
  assert.equal(r.history.boardHasMore(undefined, ALL), true);
  const heard: boolean[] = [];
  r.store.subscribe(() => heard.push(r.history.boardHasMore(undefined, ALL)));
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.equal(heard.at(-1), false);
  assert.equal(r.history.boardHasMore(undefined, ALL), false);
});

test("a channel with no horizon leaves the board with more, and rows wanted of it ask nothing", async () => {
  const r = rig();
  const channels = [CHANNEL, SECOND];
  r.history.setBoard(() => ({ channels, shownDone: 0, horizonChannel: undefined }));
  r.history.wantDone(DONE_ROWS);
  r.history.showBoard();
  await settle();
  assert.deepEqual(r.source.asked, channels);
  assert.equal(r.state().boardAsking, false);
  assert.equal(r.history.boardHasMore(undefined, channels), true);
  r.history.wantDone(2 * DONE_ROWS);
  await settle();
  assert.equal(r.source.asked.length, 2, "no endless goes");
});

test("the board go skips the channels that have a home, and does nothing without inputs", async () => {
  const r = rig();
  r.history.showBoard();
  await settle();
  assert.deepEqual(r.source.asked, [], "no provider, no go");
  assert.equal(r.state().boardAsking, false);
  r.history.show(CHANNEL);
  await settle();
  provide(r, ALL, { perDone: 1 });
  const before = r.source.asked.length;
  r.history.showBoard();
  await settle();
  assert.deepEqual(r.source.asked.slice(before, before + 2), [SECOND, THIRD]);
});

test("the floors are read when the board is shown, after pages and after drops", async () => {
  const r = rig();
  const channels = [CHANNEL, SECOND];
  provide(r, channels, { perDone: 1 });
  r.source.floors.set(SECOND, 55);
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  assert.equal(r.state().floors.get(SECOND), 55);
  assert.equal(r.state().floors.get(CHANNEL), 100, "read before any page");
  r.source.holdBack = false;
  r.source.release();
  await settle();
  for (const channel of channels)
    assert.equal(r.state().floors.get(channel), r.source.floorAt(channel), "after the pages");
  r.history.show(CHANNEL);
  await settle();
  assert.equal(r.state().floors.get(CHANNEL), 70);
  r.source.floors.set(SECOND, 200); // the board pages the other channel, so that this one's drop runs
  r.source.holdBack = true; // the board's own pages wait: only the drop moves the floor now
  r.history.showBoard();
  await settle();
  assert.ok(r.source.drops.some((d) => d.channel === CHANNEL));
  assert.equal(r.state().floors.get(CHANNEL), 90);
});

test("Done opened on a board already read asks the pages it lacks, and none once it holds them", async () => {
  const r = rig();
  const inputs = provide(r, ALL, { perDone: 4 });
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 3);
  r.history.wantDone(DONE_ROWS);
  await settle();
  assert.equal(r.source.asked.length, 8);
  assert.equal(inputs().shownDone, DONE_ROWS);
  r.history.wantDone(DONE_ROWS);
  await settle();
  assert.equal(r.source.asked.length, 8);
  r.history.wantDone(2 * DONE_ROWS);
  await settle();
  assert.equal(inputs().shownDone, 2 * DONE_ROWS, "the next rows, over more than one go");
});

test("Done opened on a history that holds nothing older asks nothing", async () => {
  const r = rig();
  r.source.script = () => [10, true];
  provide(r, ALL);
  r.history.showBoard();
  await settle();
  r.history.wantDone(DONE_ROWS);
  await settle();
  assert.equal(r.source.asked.length, 3);
});

test("rows wanted during a go are read by it", async () => {
  const r = rig();
  provide(r, ALL, { perDone: 4 });
  await heldBoard(r, () => r.history.wantDone(DONE_ROWS));
  assert.equal(r.source.asked.length, 8);
});

test("Done folded during a go ends the paging", async () => {
  const r = rig();
  provide(r, ALL, { perDone: 1000 });
  r.history.wantDone(DONE_ROWS);
  await heldBoard(r, () => r.history.wantDone(0));
  assert.deepEqual(r.source.asked, ALL);
});

test("rows wanted off the board ask nothing", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  provide(r, ALL, { perDone: 4 });
  const before = r.source.asked.length;
  r.history.wantDone(DONE_ROWS);
  await settle();
  assert.equal(r.source.asked.length, before);
});

test("a go that ends on its cap adding no row is followed by another while Done is open", async () => {
  const board = async (open: boolean) => {
    const r = rig({ loaded: false });
    r.source.script = () => [0, r.source.asked.length >= 14];
    provide(r, ALL);
    if (open) r.history.wantDone(DONE_ROWS);
    r.history.showBoard();
    r.link.reading({ is: "loaded" });
    await settle();
    return r;
  };
  const on = await board(true);
  assert.equal(holdsAll(on), true);
  assert.equal(on.source.asked.length, 16, "goes of eight and five pages, then one to the end");
  assert.equal((await board(false)).source.asked.length, 3, "folded, the first pages");
});

// MARK: what leaving the board lets go

async function pagedBoard(perDone = 4): Promise<Rig> {
  const r = rig();
  provide(r, ALL, { perDone });
  r.history.wantDone(DONE_ROWS);
  r.history.showBoard();
  await settle();
  return r;
}

test("leaving the board drops every channel it paged back to its home, never the one shown next", async () => {
  const r = await pagedBoard();
  assert.equal(r.source.asked.length, 8);
  assert.equal(r.source.drops.length, 0, "nothing is dropped while the board shows");
  r.history.show(SECOND);
  await settle();
  assert.deepEqual(r.source.drops.map((d) => d.channel).sort(), [CHANNEL, THIRD].sort());
  assert.deepEqual(
    r.source.drops.map((d) => d.upTo),
    [90, 90],
  );
});

test("leaving the board lets go only of the channels past their first page", async () => {
  const r = await pagedBoard(2);
  r.history.show(SECOND);
  await settle();
  assert.deepEqual(
    r.source.drops.map((d) => d.channel),
    [CHANNEL],
  );
});

test("the panel's thread of a channel paged by the board is kept by its drop", async () => {
  const r = await pagedBoard();
  r.history.open(threadKey(50));
  await settle();
  r.history.show(SECOND);
  await settle();
  assert.equal(r.source.drops.length, 2);
  assert.deepEqual(r.source.drops.find((d) => d.channel === CHANNEL)?.keep, [ref(50)]);
  assert.deepEqual(r.source.drops.find((d) => d.channel === THIRD)?.keep, []);
});

test("a channel shown in the middle of a board go stops it", async () => {
  const r = rig();
  r.history.wantDone(DONE_ROWS);
  provide(r, ALL, { perDone: 4 });
  await heldBoard(r, () => r.history.show(ELSEWHERE));
  assert.deepEqual(
    r.source.asked.filter((asked) => asked !== ELSEWHERE),
    [CHANNEL],
  );
  assert.equal(r.state().boardAsking, false);
});

test("a channel shown while the board pages it is never dropped", async () => {
  const r = rig();
  r.history.wantDone(DONE_ROWS);
  provide(r, [CHANNEL], { perDone: 1000 });
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  r.source.release();
  await settle();
  assert.equal(r.source.asked.length, 2);
  r.history.show(CHANNEL);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.equal(r.source.drops.length, 0);
});

test("a drop never runs on a channel the board is paging", async () => {
  const r = rig();
  r.history.wantDone(DONE_ROWS);
  provide(r, [CHANNEL], { perDone: 1000 });
  r.source.script = () => [10, r.source.asked.length >= 8]; // the opening goes end at the first message
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  // A thread closes while the board's page is in flight: its channel's drop waits.
  r.source.holdBack = false;
  r.history.open(threadKey(50));
  await settle();
  r.history.open(undefined);
  r.source.holdBack = true;
  r.source.release(); // page 1 lands: the board asks page 2
  await settle();
  assert.equal(asks(r, CHANNEL), 2);
  assert.equal(r.source.drops.length, 0);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.ok(r.source.drops.length > 0, "the drop runs once the board go ends");
});

test("a page in flight is awaited by the board, not asked twice", async () => {
  const r = rig();
  provide(r, ALL, { perDone: 1 });
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.history.showBoard();
  await settle();
  assert.deepEqual(r.source.asked, [CHANNEL]);
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.deepEqual(r.source.asked, ALL);
});

test("entering the board with an open thread keeps it and its place", async () => {
  const r = rig();
  r.source.script = () => [10, true]; // the first message is held: the board does not page the channel, and its drop runs
  provide(r, [CHANNEL], { perDone: 1000 });
  r.history.show(CHANNEL);
  await settle();
  r.history.open(threadKey(50));
  await settle();
  r.history.showBoard();
  await settle();
  assert.deepEqual(r.source.drops[0]?.keep, [ref(50)]);
});

test("showing a channel keeps the panel's thread, and closing it drops its own channel", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  r.history.open(threadKey(50));
  await settle();
  r.history.show(SECOND);
  await settle();
  assert.equal(r.source.drops.length, 1);
  assert.deepEqual(r.source.drops[0]?.keep, [ref(50)]);
  r.history.open(undefined);
  await settle();
  assert.equal(r.source.drops.length, 2);
  assert.equal(r.source.drops[1]?.channel, CHANNEL);
  assert.deepEqual(r.source.drops[1]?.keep, []);
});

// MARK: restarts, and the board's orderings

test("a restart cuts the board go and it is asked again at loaded", async () => {
  const r = rig();
  provide(r, [CHANNEL, SECOND], { perDone: 1 });
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  r.link.reading({ is: "reset" });
  assert.equal(r.state().boardAsking, false);
  r.source.held = [];
  r.source.holdBack = false;
  await settle();
  assert.deepEqual(r.source.asked, [CHANNEL], "the cut go asks nothing more");
  r.link.reading({ is: "loaded" });
  await settle();
  assert.deepEqual(r.source.asked, [CHANNEL, CHANNEL, SECOND]);
});

/** The board's inputs over a list that grows: no horizon channel while a listed channel that is not done has no floor. */
function growing(r: Rig, list: readonly Hex[]): () => BoardInputs {
  const inputs = (): BoardInputs => {
    const open = list.filter((channel) => !r.holdsFirst(channelKey(channel)));
    return {
      channels: [...list],
      shownDone: 0,
      horizonChannel: open.every((channel) => r.state().floors.has(channel)) ? open[0] : undefined,
    };
  };
  r.history.setBoard(inputs);
  return inputs;
}

test("a channel listed while Done is open gets its first page when the rows are asked again", async () => {
  const r = rig();
  const list = [CHANNEL, SECOND];
  r.source.script = (key) => [10, r.source.floorAt(key) <= 30];
  const inputs = growing(r, list);
  r.history.wantDone(DONE_ROWS);
  r.history.showBoard();
  await settle();
  assert.ok(r.source.asked.includes(SECOND));
  r.link.reading(delivered(row(THIRD, 250)));
  list.push(THIRD);
  assert.equal(inputs().horizonChannel, undefined);
  r.history.wantDone(DONE_ROWS);
  await settle();
  assert.ok(r.source.asked.includes(THIRD));
});

test("a channel listed while a go runs gets its first page in the go that follows", async () => {
  const r = rig();
  const list = [CHANNEL, SECOND];
  r.source.script = (key) => [10, r.source.floorAt(key) <= 30];
  growing(r, list);
  r.history.wantDone(DONE_ROWS);
  await heldBoard(r, () => {
    r.link.reading(delivered(row(THIRD, 250)));
    list.push(THIRD);
    r.history.wantDone(DONE_ROWS);
  });
  assert.ok(r.source.asked.includes(THIRD));
});

test("a restart while the board reads a home asks that channel's first page again", async () => {
  const r = rig();
  r.history.setBoard(() => ({
    channels: [CHANNEL, SECOND],
    shownDone: 0,
    horizonChannel: undefined,
  }));
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  // The next floor reads of the channel: the one after the page, then the board's home, which waits.
  r.source.gateChannel = CHANNEL;
  r.source.gateCountdown = 2;
  r.source.release();
  await settle();
  assert.ok(r.source.gate, "the board reads the home");
  r.link.reading({ is: "reset" });
  r.source.held = [];
  r.source.holdBack = false;
  r.source.gate?.();
  await settle();
  r.link.reading({ is: "loaded" });
  await settle();
  assert.deepEqual(r.source.asked, [CHANNEL, CHANNEL, SECOND]);
});

test("a go ending on a done page of the horizon channel is followed by another when another channel becomes the horizon", async () => {
  const r = rig();
  r.source.script = (key) => [10, asks(r, key) >= 6];
  const listed = [CHANNEL, SECOND];
  provide(r, listed, { perDone: 1000 });
  r.history.wantDone(DONE_ROWS);
  r.history.showBoard();
  await settle();
  assert.equal(asks(r, CHANNEL), 6);
  assert.equal(asks(r, SECOND), 6);
  assert.equal(r.state().boardAsking, false);
});

test("a channel the board pages takes back the drop held since the board was shown", async () => {
  const r = rig();
  r.history.wantDone(DONE_ROWS);
  provide(r, [CHANNEL], { perDone: 1000 });
  r.source.script = () => [10, r.source.asked.length >= 8];
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.source.release();
  await settle();
  assert.equal(r.source.asked.length, 2);
  r.history.showBoard(); // the drop of the channel is held back: its go runs
  r.source.holdBack = false;
  r.source.release();
  await settle();
  assert.ok(r.source.asked.length > 3);
  assert.equal(r.source.drops.length, 0);
  r.history.show(SECOND);
  await settle();
  assert.deepEqual(
    r.source.drops.map((d) => [d.channel, d.upTo]),
    [[CHANNEL, 90]],
  );
});

test("the board go pages the channel just left with no drop beside its page, which waits for the board to be left", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  // The rows wanted are never held: the go asks all of its five pages.
  provide(r, [CHANNEL], { perDone: 1000 });
  r.history.wantDone(DONE_ROWS);
  r.source.script = () => [10, r.source.asked.length >= 12];
  const before = r.source.asked.length;
  r.history.showBoard(); // the drop starts reading the floor, and the go pages the same channel at once
  await settle();
  assert.ok(r.source.asked.length - before >= 5, `${r.source.asked.length - before} pages`);
  assert.equal(r.source.drops.length, 0);
  r.history.show(SECOND);
  await settle();
  assert.deepEqual(
    r.source.drops.map((d) => [d.channel, d.upTo]),
    [[CHANNEL, 90]],
  );
});

test("a leave the board took back while its drop read the floor does not run when the go ends", async () => {
  const r = rig();
  r.history.wantDone(DONE_ROWS);
  r.history.show(CHANNEL);
  await settle();
  provide(r, [CHANNEL]);
  r.source.script = () => [10, true]; // the board's one page is the channel's last
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  r.source.release();
  await settle();
  assert.equal(r.state().boardAsking, false);
  assert.deepEqual(r.source.drops, []);
});

test("a board go that ends while the leave's drop reads the floor leaves that drop until the board is left", async () => {
  const r = rig();
  r.history.wantDone(DONE_ROWS);
  r.history.show(CHANNEL);
  await settle();
  provide(r, [CHANNEL]);
  r.source.script = () => [10, true]; // the board's one page is the channel's last: its go ends at once
  r.source.gateChannel = CHANNEL;
  r.source.gateCountdown = 1; // the leave's drop reads the floor first
  r.history.showBoard();
  await settle();
  assert.equal(r.state().boardAsking, false);
  assert.ok(r.source.gate);
  r.source.gate?.();
  await settle();
  assert.equal(r.source.drops.length, 0, "no drop while the board shows what it paged");
  r.history.show(SECOND);
  await settle();
  assert.deepEqual(
    r.source.drops.map((d) => d.channel),
    [CHANNEL],
  );
});

test("the left channel's go ending after the board paged it leaves no drop when the board go ends", async () => {
  const r = rig();
  r.history.wantDone(DONE_ROWS);
  const inputs = provide(r, [CHANNEL], { perDone: 1, minus: 10 }); // 20 done rows from the third page
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.source.release();
  await settle();
  r.history.showBoard(); // the go of the channel has page 2 in flight: its leave is held back
  await settle();
  // The floor read after page 2 is slow: the board, the page's other waiter, waits for it too, and asks page 3 while the go reads on.
  r.source.gateChannel = CHANNEL;
  r.source.gateCountdown = 1;
  r.source.release();
  await settle();
  assert.equal(r.source.asked.length, 2);
  assert.ok(r.source.gate);
  r.source.gate?.();
  await settle();
  assert.equal(r.source.asked.length, 3);
  r.source.release(); // page 3: 30 rows, the goal; the board go ends
  await settle();
  assert.equal(r.state().boardAsking, false, `${r.source.asked.length} ${inputs().shownDone}`);
  assert.equal(r.source.drops.length, 0);
  r.history.show(SECOND);
  await settle();
  assert.deepEqual(
    r.source.drops.map((d) => d.channel),
    [CHANNEL],
  );
});

test("a page reads the floor after it only while the board shows", async () => {
  const r = rig();
  r.source.script = () => [10, true];
  r.history.show(CHANNEL);
  await settle();
  // The one noted before the page: it is not read again, though the page moved it to 90.
  assert.equal(r.state().floors.get(CHANNEL), 100);

  const other = rig();
  other.source.script = () => [10, true];
  provide(other, [CHANNEL]);
  other.source.holdBack = true;
  other.history.showBoard();
  await settle();
  assert.equal(other.state().floors.get(CHANNEL), 100);
  other.source.holdBack = false;
  other.source.release();
  await settle();
  assert.equal(other.state().floors.get(CHANNEL), 90);
});

test("a restart with a thread open on another channel than the shown one asks its page again", async () => {
  const r = rig();
  r.history.show(CHANNEL);
  await settle();
  const key = threadKey(50, SECOND);
  const id = SECOND + key.thread;
  r.history.open(key);
  await settle();
  assert.equal(asks(r, id), 1);
  r.link.reading({ is: "reset" });
  r.link.reading({ is: "loaded" });
  await settle();
  assert.equal(asks(r, id), 2);
});

// MARK: the board's first pages

test("readsFirstPages holds while a listed channel has no floor, or a go runs with one lacking its first page", async () => {
  const r = rig();
  r.history.wantDone(DONE_ROWS);
  const channels = [CHANNEL, SECOND];
  provide(r, channels, { perDone: 1000 });
  assert.equal(r.history.readsFirstPages(channels), true, "no floor yet");
  assert.equal(r.history.readsFirstPages([]), false);
  const heard: boolean[] = [];
  r.store.subscribe(() => heard.push(r.history.readsFirstPages(channels)));
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  assert.equal(r.state().floors.size, 2);
  assert.equal(r.history.readsFirstPages(channels), true, "the go has no first page yet");
  r.source.release();
  await settle();
  assert.equal(r.history.readsFirstPages(channels), true, "one channel is left");
  r.source.release();
  await settle();
  assert.equal(r.source.held.length, 1, "a page past the first ones");
  assert.equal(r.history.readsFirstPages(channels), false, "every first page is read");
  assert.equal(heard.at(-1), false, "and the subscribers heard it");
});

test("readsFirstPages is false once no read will end", () => {
  const r = rig();
  assert.equal(r.history.readsFirstPages([CHANNEL]), true);
  r.link.reading({ is: "unreached" });
  assert.equal(r.history.readsFirstPages([CHANNEL]), false);
});

// MARK: the board's first go, under which the board waits

test("the board is opened when its first go ends, whatever goes follow", async () => {
  const r = rig();
  r.history.wantDone(DONE_ROWS);
  provide(r, ALL, { perDone: 5 }); // the first go of eight pages leaves the goal unmet
  r.source.holdBack = true;
  r.history.showBoard();
  await settle();
  for (let page = 1; page <= 8; page++) {
    assert.equal(r.state().boardOpened, false, `before page ${page} is answered`);
    r.source.release();
    await settle();
  }
  assert.equal(r.state().boardOpened, true);
  assert.equal(r.state().boardAsking, true, "another go follows");
});

test("a first go that a refused page ends opens the board", async () => {
  const r = rig();
  provide(r, ALL);
  r.source.outcome = "refused";
  r.history.showBoard();
  await settle();
  assert.equal(r.state().boardOpened, true);
});

test("a board left during its first go is opened only by a go that ends on it", async () => {
  const r = rig();
  provide(r, ALL);
  await heldBoard(r, () => r.history.show(ELSEWHERE));
  assert.equal(r.state().boardOpened, false);
  r.history.showBoard();
  await settle();
  assert.equal(r.state().boardOpened, true);
  r.history.show(ELSEWHERE);
  assert.equal(r.state().boardOpened, true, "an opened board stays so");
});

test("a board left and shown again before its page is answered goes on to open", async () => {
  const r = rig();
  provide(r, ALL);
  await heldBoard(r, () => {
    r.history.show(ELSEWHERE);
    r.history.showBoard();
  });
  assert.equal(r.state().boardOpened, true);
});

test("a restart in the first board go leaves it unopened until the go made at loaded ends, as a reset does", async () => {
  const r = rig();
  provide(r, ALL);
  await heldBoard(r, () => r.link.reading(delivered({ do: "incarnation", changed: true })));
  assert.equal(r.state().boardOpened, false);
  r.link.reading({ is: "loaded" });
  await settle();
  assert.equal(r.state().boardOpened, true);
  r.link.reading({ is: "reset" });
  assert.equal(r.state().boardOpened, false);
});
