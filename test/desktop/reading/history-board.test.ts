/**
 * The history's board goes (`history.ts`): the board's cases (sessions board design, 4.3). The board's
 * inputs are stand-ins of what the board's own model builds (`history-rig.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type BoardInputs,
  ENDED_FIRST,
  ENDED_ROWS,
  lacksOpeningGoal,
} from "../../../desktop/pages/shared/reading/history.ts";
import {
  CHANNEL,
  channelKey,
  delivered,
  ELSEWHERE,
  provide,
  provideGoalReached,
  provideOpening,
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

test("the board go reads one page of every channel, then pages the horizon channel up to the goal", async () => {
  const r = rig();
  provide(r, ALL);
  r.history.showBoard();
  assert.equal(r.state().boardAsking, true, "the end row shows its spinner while the go runs");
  await settle();
  assert.deepEqual(r.source.asked, [...ALL, CHANNEL]);
  assert.equal(r.state().boardAsking, false);
});

test("the board go asks at most five pages past the first pages", async () => {
  const r = rig();
  provideGoalReached(r, ALL);
  r.history.showBoard();
  await settle();
  assert.deepEqual(r.source.asked, [...ALL, ...Array(5).fill(CHANNEL)]);
  assert.equal(r.state().boardAsking, false);
});

test("the opening board goes on while Ended is folded until it shows the goal's ended rows", async () => {
  const r = rig();
  const inputs = provide(r, ALL, { perEnded: 5 }); // 2 ended rows a page: the first go ends at 16
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 10, "the go of eight pages, then one of two");
  assert.ok(inputs().shownEnded >= ENDED_ROWS);
  assert.equal(r.state().boardAsking, false);
  await settle();
  assert.equal(r.source.asked.length, 10, "no third go without the end row");
});

test("the opening board goes on until the history has no more when it holds fewer ended rows than the goal", async () => {
  const r = rig();
  r.source.script = () => [10, r.source.asked.length >= 12];
  const inputs = provide(r, ALL, { perEnded: 100 });
  r.history.showBoard();
  await settle();
  assert.equal(holdsAll(r), true);
  assert.equal(r.state().boardAsking, false);
  assert.ok(inputs().shownEnded < ENDED_ROWS, "precondition: the goal is not reached");
  const asked = r.source.asked.length;
  assert.ok(asked > 8);
  await settle();
  assert.equal(r.source.asked.length, asked);
});

test("the opening board does not go on after a page nothing answered", async () => {
  const r = rig();
  r.source.moves = false;
  provide(r, ALL, { perEnded: 4 });
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 1);
  assert.equal(r.state().boardAsking, false);
});

test("leaving the board ends the opening goes", async () => {
  const r = rig();
  provide(r, ALL, { perEnded: 4 });
  await heldBoard(r, () => r.history.show(SECOND));
  assert.equal(r.state().boardAsking, false);
  assert.ok(r.source.asked.length < 8, `${r.source.asked.length} pages`);
  const asked = r.source.asked.length;
  await settle();
  assert.equal(r.source.asked.length, asked);
});

test("a restart ends the opening goes of the old connection", async () => {
  const r = rig();
  provide(r, ALL, { perEnded: 4 });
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
  assert.ok(r.source.asked.includes(SECOND), "the new connection reads the first pages again");
});

test("boardHasMore changes when the last page lands, and the subscribers are told", async () => {
  const r = rig();
  // The first messages of two channels are held by their first pages, the second's by the sixth page asked: the last of the board.
  r.source.script = (key) => [10, key !== SECOND || r.source.asked.length >= 6];
  provide(r, ALL, { perEnded: 100 });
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

test("a channel with no horizon leaves the board with more, and the goes that follow ask nothing and end", async () => {
  for (const endRow of [false, true]) {
    const r = rig();
    const channels = [CHANNEL, SECOND];
    r.history.setBoard(() => ({
      channels,
      shownEnded: 0,
      recent: 0,
      recentComplete: true,
      horizonChannel: undefined,
    }));
    r.history.showBoard();
    if (endRow) r.history.reachedBoardEnd();
    await settle();
    assert.deepEqual(r.source.asked, channels, `${endRow}`);
    assert.equal(r.state().boardAsking, false);
    assert.equal(r.history.boardHasMore(undefined, channels), true);
    await settle();
    assert.equal(r.source.asked.length, 2, `${endRow}: no endless goes`);
  }
});

test("the board go skips the channels that have a home, and does nothing without inputs", async () => {
  const r = rig();
  r.history.showBoard();
  await settle();
  assert.deepEqual(r.source.asked, [], "no provider, no go");
  assert.equal(r.state().boardAsking, false);
  r.history.show(CHANNEL);
  await settle();
  provide(r, ALL, { perEnded: 1 });
  const before = r.source.asked.length;
  r.history.showBoard();
  await settle();
  assert.deepEqual(r.source.asked.slice(before, before + 2), [SECOND, THIRD]);
});

test("the floors are read when the board is shown, after pages and after drops", async () => {
  const r = rig();
  const channels = [CHANNEL, SECOND];
  provide(r, channels, { perEnded: 1 });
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

test("the end row's appearance asks the next go only while another page exists", async () => {
  const r = rig();
  provide(r, ALL, { perEnded: 4 });
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 8);
  r.history.reachedBoardEnd();
  await settle();
  assert.equal(r.source.asked.length, 13);

  const other = rig();
  other.source.script = () => [10, true];
  provide(other, ALL);
  other.history.showBoard();
  await settle();
  assert.equal(other.source.asked.length, 3);
  other.history.reachedBoardEnd();
  await settle();
  assert.equal(other.source.asked.length, 3, "nothing older is left");
});

test("the end row reached during a go starts one more when it ends", async () => {
  const r = rig();
  provide(r, ALL, { perEnded: 4 });
  await heldBoard(r, () => {
    r.history.reachedBoardEnd();
    r.history.reachedBoardEnd();
  });
  assert.equal(r.source.asked.length, 13);
});

test("an end row made for a shorter list than the go leaves asks no more, and one for the same list does", async () => {
  const first = rig();
  const inputs = provide(first, ALL, { perEnded: 4 });
  first.history.showBoard();
  await settle();
  const left = inputs().shownEnded;
  assert.ok(left > 0);

  const shorter = rig();
  provide(shorter, ALL, { perEnded: 4 });
  await heldBoard(shorter, () => shorter.history.reachedBoardEnd(0));
  assert.equal(shorter.source.asked.length, 8);

  const same = rig();
  provide(same, ALL, { perEnded: 4 });
  await heldBoard(same, () => same.history.reachedBoardEnd(left));
  assert.equal(same.source.asked.length, 13);
});

test("an end row that left before the go ends asks nothing", async () => {
  const r = rig();
  provide(r, ALL, { perEnded: 4 });
  await heldBoard(r, () => {
    r.history.reachedBoardEnd();
    r.history.leftBoardEnd();
  });
  assert.equal(r.source.asked.length, 8);
});

test("an end row that leaves more often than it came is counted as off screen", async () => {
  const r = rig();
  provideGoalReached(r, ALL);
  r.history.leftBoardEnd();
  r.source.script = () => [0, r.source.asked.length >= 14];
  r.history.reachedBoardEnd();
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 16, "the row is on screen");
});

// MARK: the opening goal (Recent and Ended)

test("the opening goal needs Recent complete, 20 rows and 10 in Ended", () => {
  const lacks = (recent: number, ended: number, complete = true) =>
    lacksOpeningGoal({
      channels: [CHANNEL],
      shownEnded: recent + ended,
      recent,
      recentComplete: complete,
      horizonChannel: CHANNEL,
    });
  assert.equal(ENDED_FIRST, 10, "Ended's fold is the least it holds");
  assert.equal(ENDED_ROWS, 20);
  for (const [recent, ended, complete, expected] of [
    [10, 10, false, true],
    [0, 25, false, true],
    [10, 10, true, false],
    [0, 20, true, false],
    [40, 10, true, false],
    [11, 9, true, true],
    [25, 9, true, true],
    [10, 9, true, true],
    [0, 19, true, true],
    [0, 0, true, true],
    [0, 0, false, true],
  ] as const)
    assert.equal(lacks(recent, ended, complete), expected, `${recent} ${ended} ${complete}`);
});

test("the opening board goes on while Recent is incomplete and stops on its last page", async () => {
  const r = rig();
  const inputs = provideOpening(r, ALL, 20, 14);
  r.history.showBoard();
  await settle();
  assert.ok(inputs().shownEnded >= ENDED_ROWS);
  assert.equal(r.source.asked.length, 14, "goes of eight, five and one page");
  assert.equal(r.state().boardAsking, false);
  await settle();
  assert.equal(r.source.asked.length, 14);
});

test("the opening board stops when Recent is complete and Ended holds 10", async () => {
  const r = rig();
  r.history.setBoard(() => ({
    channels: ALL,
    shownEnded: 20,
    recent: 10,
    recentComplete: true,
    horizonChannel: ALL.find((channel) => !r.holdsFirst(channelKey(channel))),
  }));
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 8);
  assert.equal(r.state().boardAsking, false);
});

test("the opening board goes on while Ended holds fewer than 10 rows whatever Recent holds", async () => {
  const r = rig();
  const inputs = provideOpening(r, ALL, 15, 0);
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 10);
  assert.equal(inputs().shownEnded, 25);
  assert.equal(r.state().boardAsking, false);
});

test("the opening board stops when the history ends with Recent incomplete", async () => {
  const r = rig();
  r.source.script = () => [10, r.source.asked.length >= 12];
  provideOpening(r, ALL, 20, 1000);
  r.history.showBoard();
  await settle();
  assert.equal(holdsAll(r), true);
  assert.equal(r.state().boardAsking, false);
  const asked = r.source.asked.length;
  await settle();
  assert.equal(r.source.asked.length, asked);
  assert.ok(asked < 40);
});

test("the opening board does not go on after a stuck page while Recent is incomplete", async () => {
  const r = rig();
  r.source.moves = false;
  provideOpening(r, ALL, 20, 1000);
  r.history.showBoard();
  await settle();
  assert.equal(r.source.asked.length, 1);
  assert.equal(r.state().boardAsking, false);
});

test("leaving the board ends the opening goes while Recent is incomplete", async () => {
  const r = rig();
  provideOpening(r, ALL, 20, 1000);
  await heldBoard(r, () => r.history.show(SECOND));
  assert.equal(r.state().boardAsking, false);
  const asked = r.source.asked.length;
  assert.ok(asked < 8);
  await settle();
  assert.equal(r.source.asked.length, asked);
});

test("a board go that ends on its cap adding no row is followed by another while the end row is on screen", async () => {
  const board = async (endRow: boolean) => {
    const r = rig({ loaded: false });
    r.source.script = () => [0, r.source.asked.length >= 14];
    provideGoalReached(r, ALL);
    if (endRow) r.history.reachedBoardEnd();
    r.history.showBoard();
    r.link.reading({ is: "loaded" });
    await settle();
    return r;
  };
  const on = await board(true);
  assert.equal(holdsAll(on), true);
  assert.equal(on.source.asked.length, 16, "goes of eight and five pages, then one to the end");
  assert.equal((await board(false)).source.asked.length, 8, "with the row off screen, the one go");
});

// MARK: what leaving the board lets go

async function pagedBoard(perEnded = 4): Promise<Rig> {
  const r = rig();
  provide(r, ALL, { perEnded });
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
  provide(r, ALL, { perEnded: 4 });
  await heldBoard(r, () => r.history.show(ELSEWHERE));
  assert.deepEqual(
    r.source.asked.filter((asked) => asked !== ELSEWHERE),
    [CHANNEL],
  );
  assert.equal(r.state().boardAsking, false);
});

test("a channel shown while the board pages it is never dropped", async () => {
  const r = rig();
  provide(r, [CHANNEL], { perEnded: 1000 });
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
  provide(r, [CHANNEL], { perEnded: 1000 });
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
  provide(r, ALL, { perEnded: 1 });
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
  provide(r, [CHANNEL], { perEnded: 1000 });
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
  provide(r, [CHANNEL, SECOND], { perEnded: 1 });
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

test("a channel listed while the board shows gets its first page", async () => {
  const r = rig();
  const list = [CHANNEL, SECOND];
  r.source.script = (key) => [10, r.source.floorAt(key) <= 30];
  // The board has no horizon channel while a listed channel that is not done has no floor (`SessionsBoard.init`).
  const inputs = (): BoardInputs => {
    const open = list.filter((channel) => !r.holdsFirst(channelKey(channel)));
    return {
      channels: [...list],
      shownEnded: 0,
      recent: 0,
      recentComplete: true,
      horizonChannel: open.every((channel) => r.state().floors.has(channel)) ? open[0] : undefined,
    };
  };
  r.history.setBoard(inputs);
  r.history.reachedBoardEnd(); // the end row is on screen from the first draw
  r.history.showBoard();
  await settle();
  assert.ok(r.source.asked.includes(SECOND));
  r.link.reading(delivered(row(THIRD, 250)));
  list.push(THIRD);
  assert.equal(inputs().horizonChannel, undefined);
  r.history.leftBoardEnd();
  r.history.reachedBoardEnd();
  await settle();
  assert.ok(r.source.asked.includes(THIRD));
});

test("a restart while the board reads a home asks that channel's first page again", async () => {
  const r = rig();
  r.history.setBoard(() => ({
    channels: [CHANNEL, SECOND],
    shownEnded: 0,
    recent: 0,
    recentComplete: true,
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
  provideGoalReached(r, listed);
  r.history.reachedBoardEnd();
  r.history.showBoard();
  await settle();
  assert.equal(asks(r, CHANNEL), 6);
  assert.equal(asks(r, SECOND), 6);
  assert.equal(r.state().boardAsking, false);
});

test("a channel the board pages takes back the drop held since the board was shown", async () => {
  const r = rig();
  provide(r, [CHANNEL], { perEnded: 1000 });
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
  // The opening goal is not met until 100 pages were asked: the go asks all of its five.
  provideOpening(r, [CHANNEL], 0, 100);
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
  const inputs = provide(r, [CHANNEL], { perEnded: 1, minus: 10 }); // 20 ended rows from the third page
  r.source.holdBack = true;
  r.history.show(CHANNEL);
  await settle();
  r.source.release();
  await settle();
  r.history.showBoard(); // the go of the channel has page 2 in flight: its leave is held back
  await settle();
  // The go's floor read after page 2 comes back after the board, the page's other waiter, asked page 3.
  r.source.gateChannel = CHANNEL;
  r.source.gateCountdown = 1;
  r.source.release();
  await settle();
  assert.equal(r.source.asked.length, 3);
  assert.ok(r.source.gate);
  r.source.gate?.();
  await settle();
  r.source.release(); // page 3: 30 rows, the goal; the board go ends
  await settle();
  assert.equal(r.state().boardAsking, false, `${r.source.asked.length} ${inputs().shownEnded}`);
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
  assert.equal(r.state().floors.get(CHANNEL), undefined);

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
  const channels = [CHANNEL, SECOND];
  provide(r, channels, { perEnded: 1000 });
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
  provide(r, ALL, { perEnded: 5 }); // the first go of eight pages leaves the goal unmet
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
