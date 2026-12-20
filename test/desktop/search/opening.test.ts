/**
 * The opening of a result in the channel's conversation (#110, W3b; U4's rules cr1 to cr5, ported from `SearchResultsModelTests` and `SearchOpeningTests`): the pages that load down to
 * the message and no further, the row it opens at, the mark and its time, and the end of an opening that the person left, replaced or closed. The history is a stand-in that pages as
 * the real one loops (`settled` before each page), the list's reveal a recorder, the clock the test's. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RevealedRow, RevealRequest } from "../../../desktop/pages/shared/column/reveal.ts";
import type { Hex } from "../../../desktop/pages/shared/reading/ids.ts";
import {
  createOpening,
  type Drawn,
  drawnRows,
  MARK_CLASS,
  MARK_MS,
  type OpeningDeps,
} from "../../../desktop/pages/shell/search/opening.ts";
import type { Opening } from "../../../desktop/pages/shell/search/results.ts";
import { taken } from "../reading/fake-link.ts";
import { delivered, row as message, rig } from "../reading/history-rig.ts";
import { A, ALICE, B, ManualClock, nameOf, settle } from "./rig.ts";

/** A row's element: its classes, how many times a class was put on it, and what was done to it in order. */
class Row implements RevealedRow {
  readonly classes = new Set<string>();
  readonly log: string[] = [];
  adds = 0;
  readonly classList = {
    add: (name: string) => {
      this.classes.add(name);
      this.adds++;
      this.log.push("add");
    },
    remove: (name: string) => {
      this.classes.delete(name);
      this.log.push("remove");
    },
  };
  get offsetWidth(): number {
    this.log.push("layout");
    return 0;
  }
  get marked(): boolean {
    return this.classes.has(MARK_CLASS);
  }
}

/** The thread side of the controller, which no case of the channel's opening reaches (`thread-opening.test.ts` drives it). */
const NO_THREAD: OpeningDeps["thread"] = {
  load: async () => false,
  way: () => undefined,
  open: () => {},
  cancel: () => {},
};

const row = (position: number): Drawn => ({ position, key: `k${position}` });

function opening(position: number, serial = 1, channel: Hex = A): Opening {
  return {
    serial,
    query: "alpha",
    result: {
      position,
      key: `${ALICE}${nameOf(position)}`,
      sender: ALICE,
      name: nameOf(position),
      channel,
      kind: 1,
      time: 1_700_000_000_000 + position,
      snippet: "alpha",
    },
  };
}

/** The window's side of an opening: the channel's rows and floor as the pages bring them, what the person did, and what the controller asked. */
function make(stand: Partial<OpeningDeps> = {}) {
  const world = {
    rows: [] as Drawn[],
    floor: undefined as number | undefined,
    shown: A as Hex | undefined,
    latest: 1,
    open: true,
    /** Whether the results list is shown. */
    listed: false,
    /** The listeners of the reader's input (`onInput`) that stand now. */
    inputs: new Set<() => void>(),
    /** Each entry is what a page adds; a page past the last holds the first message. */
    pages: [] as (() => void)[],
    asked: 0,
    /** Pages wait for `release` while set. */
    hold: false,
    held: [] as (() => void)[],
    first: false,
    requests: [] as RevealRequest[],
    cancelled: [] as RevealRequest[],
  };
  const clock = new ManualClock();
  const opening_ = createOpening({
    loadChannel: async (_channel, settled) => {
      while (!world.first && !settled()) {
        world.asked++;
        if (world.hold) await new Promise<void>((resolve) => world.held.push(resolve));
        const page = world.pages.shift();
        if (page) page();
        else world.first = true;
      }
      return true;
    },
    column: () => [],
    rows: () => world.rows,
    floor: () => world.floor,
    shown: () => world.shown,
    isLatest: (held) => held.serial === world.latest,
    isOpen: () => world.open,
    isListed: () => world.listed,
    onInput: (give) => {
      world.inputs.add(give);
      return () => void world.inputs.delete(give);
    },
    reveal: {
      to: (request) => void world.requests.push(request),
      cancel: (request) => void world.cancelled.push(request),
    },
    thread: NO_THREAD,
    clock,
    ...stand,
  });
  /** A page of messages, newest first: the rows at `positions`, and the floor the page leaves. */
  const page =
    (...positions: number[]) =>
    () => {
      world.rows = [...world.rows, ...positions.map(row)].sort((a, b) => a.position - b.position);
      world.floor = Math.min(...positions);
    };
  const release = () => {
    const held = world.held;
    world.held = [];
    for (const go of held) go();
  };
  /** The reader's wheel, press or key: what every listener of `onInput` that stands is given. */
  const input = () => {
    for (const give of [...world.inputs]) give();
  };
  return { world, clock, opening: opening_, page, release, input };
}

const landed = (request: RevealRequest | undefined, el = new Row()): Row => {
  request?.landed?.(el);
  return el;
};

test("a message already loaded asks no page, opens at its own row and marks it for 1.4 s", async () => {
  const { world, clock, opening: controller } = make();
  world.rows = [row(90), row(95), row(99)];
  world.floor = 90;
  await controller.run(opening(95));
  assert.equal(world.asked, 0);
  assert.equal(world.requests.length, 1);
  assert.deepEqual(
    { channel: world.requests[0]?.channel, root: world.requests[0]?.root },
    { channel: A, root: "k95" },
  );
  const el = landed(world.requests[0]);
  assert.equal(el.marked, true, "the row it lands on is marked");
  assert.deepEqual(clock.durations, [MARK_MS]);
  assert.equal(MARK_MS, 1400);
  clock.fire();
  assert.equal(el.marked, false, "and the mark goes when its time is over");
});

test("a message older than what is loaded loads pages down to it and no further", async () => {
  const { world, opening: controller, page } = make();
  world.rows = [row(90), row(99)];
  world.floor = 90;
  world.pages = [page(80, 85), page(70, 75), page(60, 65)];
  await controller.run(opening(75));
  assert.equal(world.asked, 2, "the page that holds it is the last asked");
  assert.equal(world.requests[0]?.root, "k75");
});

test("a message the pages hold nowhere opens at the nearest row before it with no mark, once the first message is held", async () => {
  const { world, clock, opening: controller, page } = make();
  world.rows = [row(90), row(99)];
  world.floor = 90;
  world.pages = [page(80, 85, 88)];
  // 86 is not drawn (a control, a withdrawn text): the page holds 85 before it, so the pages are enough.
  await controller.run(opening(86));
  assert.equal(world.asked, 1);
  assert.equal(world.requests[0]?.root, "k85", "the nearest row before it");
  const el = landed(world.requests[0]);
  assert.equal(el.marked, false, "a row that only stands near the message says nothing of it");
  assert.equal(clock.sleeping, 0);
});

test("a message before every row opens at the first row after it, and with no row at all opens nothing", async () => {
  const first = make();
  first.world.rows = [row(50), row(60)];
  first.world.floor = 50;
  first.world.first = true;
  await first.opening.run(opening(5));
  assert.equal(first.world.requests[0]?.root, "k50", "the first drawn row after it");
  assert.equal(landed(first.world.requests[0]).marked, false);
  const none = make();
  none.world.first = true;
  await none.opening.run(opening(5));
  assert.deepEqual(none.world.requests, [], "an empty channel has no row to go to");
});

test("pages that never return leave the channel where it is: the nearest row loaded, or none", async () => {
  const { world, opening: controller } = make({ loadChannel: async () => false });
  world.rows = [row(90), row(99)];
  world.floor = 90;
  await controller.run(opening(40));
  assert.equal(
    world.requests[0]?.root,
    "k90",
    "nothing before it was loaded: the first row after it",
  );
  const none = make({ loadChannel: async () => false });
  await none.opening.run(opening(40));
  assert.deepEqual(none.world.requests, []);
});

test("U4 cr4: an older root a reply named does not settle the loop: the floor decides", async () => {
  const { world, opening: controller, page } = make();
  // The first page brought 91 to 99 and the root 5, which a reply of it named: 5 is older than the hit and older than the floor.
  world.rows = [row(5), ...[91, 92, 99].map(row)];
  world.floor = 91;
  world.pages = [page(80, 85), page(70, 75)];
  await controller.run(opening(82));
  assert.equal(
    world.asked,
    1,
    "the page that brought the floor to 80 holds what lies before the hit",
  );
  assert.equal(world.requests[0]?.root, "k80", "the nearest row before 82, not the root");
  // And a root that is itself the hit settles at once.
  const own = make();
  own.world.rows = [row(5), row(91)];
  own.world.floor = 91;
  await own.opening.run(opening(5));
  assert.equal(own.world.asked, 0);
  assert.equal(own.world.requests[0]?.root, "k5");
});

test("a floor not read yet settles nothing but the message's own row", async () => {
  const { world, opening: controller, page } = make();
  world.rows = [row(70)];
  world.pages = [page(60, 65)];
  await controller.run(opening(75));
  assert.equal(world.asked, 1, "a row before the hit is no proof with no floor: a page is asked");
  assert.equal(world.requests[0]?.root, "k70");
});

test("U4 cr3: leaving the channel while pages load stops the loop at the next page and reveals nothing", async () => {
  const { world, opening: controller, page, release } = make();
  world.rows = [row(99)];
  world.floor = 99;
  world.pages = [page(90, 95), page(80, 85), page(70, 75)];
  world.hold = true;
  const running = controller.run(opening(72));
  await settle();
  assert.equal(world.asked, 1);
  world.shown = B;
  release();
  await running;
  assert.equal(world.asked, 1, "no page is asked after the person left");
  assert.deepEqual(world.requests, []);
});

test("U4 cr3: a page that lands after the channel was left reveals nothing though its row is there", async () => {
  const { world, opening: controller, page, release } = make();
  world.rows = [row(99)];
  world.floor = 99;
  world.pages = [page(70, 75)];
  world.hold = true;
  const running = controller.run(opening(75));
  await settle();
  world.shown = undefined;
  release();
  await running;
  assert.equal(
    world.rows.some((r) => r.position === 75),
    true,
    "the row came",
  );
  assert.deepEqual(world.requests, []);
});

test("U4 cr3: a newer opening ends the older one, which then reveals nothing; the newer goes on", async () => {
  const { world, opening: controller, page, release } = make();
  world.rows = [row(99)];
  world.floor = 99;
  world.pages = [page(60, 65), page(50, 55), page(40, 45)];
  world.hold = true;
  const first = controller.run(opening(56, 1));
  await settle();
  world.latest = 2;
  const second = controller.run(opening(45, 2));
  await settle();
  release();
  await settle();
  release();
  await settle();
  release();
  await Promise.all([first, second]);
  assert.deepEqual(
    world.requests.map((r) => r.root),
    ["k45"],
    "only the newer reveals",
  );
});

test("U4 cr3: an opening that is no longer the latest (another result was clicked before it ran) reveals nothing", async () => {
  const { world, opening: controller } = make();
  world.rows = [row(95)];
  world.floor = 95;
  world.latest = 2;
  await controller.run(opening(95, 1));
  assert.deepEqual(world.requests, []);
});

test("U4 cr3: closing the search stops the loop and reveals nothing", async () => {
  const { world, opening: controller, page, release } = make();
  world.rows = [row(99)];
  world.floor = 99;
  world.pages = [page(80, 85), page(70, 75)];
  world.hold = true;
  const running = controller.run(opening(72));
  await settle();
  world.open = false;
  release();
  await running;
  assert.equal(world.asked, 1);
  assert.deepEqual(world.requests, []);
});

test("the reader's input while the pages load ends the opening: the loop stops and nothing is revealed or marked", async () => {
  const { world, clock, opening: controller, page, release, input } = make();
  world.rows = [row(99)];
  world.floor = 99;
  world.pages = [page(90, 95), page(80, 85), page(70, 75)];
  world.hold = true;
  const running = controller.run(opening(72));
  await settle();
  assert.equal(world.asked, 1);
  assert.equal(world.inputs.size, 1, "the run listens from its start");
  input();
  assert.equal(world.inputs.size, 0, "and stops listening when it ends");
  // A loop that was not ended would run on to the end instead of waiting for a page that never comes.
  world.hold = false;
  release();
  await running;
  assert.equal(world.asked, 1, "no page is asked after the input");
  assert.deepEqual(world.requests, []);
  assert.equal(clock.sleeping, 0, "nothing is marked");
});

test("the reader's input after the row landed leaves the mark to its time: the list's own hold has taken over", async () => {
  const { world, clock, opening: controller, input } = make();
  world.rows = [row(95)];
  world.floor = 95;
  await controller.run(opening(95));
  assert.equal(world.inputs.size, 1, "a request the list has not taken yet still listens");
  const el = landed(world.requests[0]);
  assert.equal(world.inputs.size, 0, "the row landed: the run no longer listens");
  input();
  assert.equal(el.marked, true);
  clock.fire();
  assert.equal(el.marked, false);
});

test("the reader's input before the row landed takes back the request the list has not taken", async () => {
  const { world, opening: controller, input } = make();
  world.rows = [row(95)];
  world.floor = 95;
  await controller.run(opening(95));
  input();
  assert.deepEqual(world.cancelled, world.requests);
  assert.equal(landed(world.requests[0]).marked, false, "a row that lands after it is not marked");
});

test("every end of a run stops its listening: a newer opening, the channel left, the search closed", async () => {
  for (const end of ["newer", "left", "closed"] as const) {
    const { world, opening: controller } = make();
    world.rows = [row(95), row(96)];
    world.floor = 95;
    await controller.run(opening(95));
    assert.equal(world.inputs.size, 1, end);
    if (end === "newer") {
      world.latest = 2;
      await controller.run(opening(96, 2));
      assert.equal(world.inputs.size, 1, "the newer run listens, the older does not");
    } else if (end === "left") world.shown = B;
    else world.open = false;
    controller.refresh();
    if (end !== "newer") assert.equal(world.inputs.size, 0, end);
  }
});

test("`← Results` while the pages load ends the opening: the loop stops and nothing is revealed or marked", async () => {
  const { world, clock, opening: controller, page, release } = make();
  world.rows = [row(99)];
  world.floor = 99;
  world.pages = [page(90, 95), page(80, 85), page(70, 75)];
  world.hold = true;
  const running = controller.run(opening(72));
  await settle();
  assert.equal(world.asked, 1);
  world.listed = true;
  controller.refresh();
  assert.equal(world.inputs.size, 0, "the refresh ended the run");
  world.hold = false;
  release();
  await running;
  assert.equal(world.asked, 1, "no page is asked while the list is shown");
  assert.deepEqual(world.requests, []);
  assert.equal(clock.sleeping, 0);
});

test("a result opened with the list not shown any more is alive: only a list shown ends it", async () => {
  const { world, opening: controller } = make();
  world.rows = [row(95)];
  world.floor = 95;
  await controller.run(opening(95));
  controller.refresh();
  assert.deepEqual(world.cancelled, [], "an opening with the list hidden is left alone");
});

test("a row that lands after the opening ended is not marked, and nothing stays of it", async () => {
  const { world, clock, opening: controller } = make();
  world.rows = [row(95)];
  world.floor = 95;
  await controller.run(opening(95));
  world.shown = B;
  const el = landed(world.requests[0]);
  assert.equal(el.marked, false);
  assert.equal(clock.sleeping, 0);
});

test("the mark goes with the opening: another opening, the channel left, the search closed", async () => {
  for (const end of ["newer", "left", "closed"] as const) {
    const { world, clock, opening: controller } = make();
    world.rows = [row(95), row(96)];
    world.floor = 95;
    await controller.run(opening(95));
    const el = landed(world.requests[0]);
    assert.equal(el.marked, true, end);
    if (end === "newer") {
      world.latest = 2;
      await controller.run(opening(96, 2));
    } else if (end === "left") world.shown = B;
    else world.open = false;
    controller.refresh();
    assert.equal(el.marked, false, `${end}: no mark is left`);
    assert.equal(clock.sleeping, 0, `${end}: the timer is cancelled`);
  }
});

test("opening the same result again marks it again, also while its first mark still stands", async () => {
  const { world, clock, opening: controller } = make();
  world.rows = [row(95)];
  world.floor = 95;
  const el = new Row();
  await controller.run(opening(95, 1));
  landed(world.requests[0], el);
  assert.equal(el.adds, 1);
  world.latest = 2;
  await controller.run(opening(95, 2));
  assert.equal(el.marked, false, "the first opening's mark is taken off when the second starts");
  landed(world.requests[1], el);
  assert.equal(el.adds, 2, "the class is put on again");
  assert.deepEqual(
    el.log.slice(-3),
    ["remove", "layout", "add"],
    "after a layout, which starts the animation again",
  );
  assert.equal(el.marked, true);
  clock.fire();
  assert.equal(el.marked, false);
  await controller.run(opening(95, 2));
  landed(world.requests[2], el);
  assert.equal(el.marked, true, "after `← Results` the same result opens and marks again");
});

test("U4 cr1: what the opening asked of the list and no list took goes when the channel is left", async () => {
  const { world, opening: controller } = make();
  world.rows = [row(95)];
  world.floor = 95;
  await controller.run(opening(95));
  const request = world.requests[0];
  world.shown = B;
  controller.refresh();
  assert.deepEqual(
    world.cancelled,
    [request],
    "the request is taken back, so that no list of the channel finds it later",
  );
  controller.refresh();
  assert.equal(world.cancelled.length, 1, "once");
});

test("a request a list took is not taken back again", async () => {
  const { world, opening: controller } = make();
  world.rows = [row(95)];
  world.floor = 95;
  await controller.run(opening(95));
  landed(world.requests[0]);
  world.shown = B;
  controller.refresh();
  assert.deepEqual(world.cancelled, []);
});

test("an opening with the search still open and the channel still shown is left alone by a refresh", async () => {
  const { world, clock, opening: controller } = make();
  world.rows = [row(95)];
  world.floor = 95;
  await controller.run(opening(95));
  const el = landed(world.requests[0]);
  controller.refresh();
  assert.equal(el.marked, true);
  assert.equal(clock.sleeping, 1);
  controller.end();
  assert.equal(el.marked, false);
});

/** The rows the column would draw of `id`, as the window reads them off the store. */
function rowsOf(r: ReturnType<typeof rig>, id: string) {
  const { reading, history } = r.store.snapshot();
  const reach = { floor: history.floors.get(id), done: history.done.has(id) };
  return drawnRows(reading.channels.get(id) as never, reach);
}

test("U4 cr4 on the real history: a root a reply named, older than the page, does not stop the loop before the hit", async () => {
  const r = rig();
  const channel = A;
  // The first page: positions 90 to 99 (the stand-in's floor starts at 100), then the root at 5 that a reply of the page names.
  await r.history.loadChannel(channel, () => r.source.asked.length >= 1);
  await taken(r.link, r.store, delivered(message(channel, 5)));
  const timeline = () => r.store.snapshot().reading.channels.get(channel)?.timeline ?? [];
  assert.deepEqual([timeline()[0], timeline().length], [5, 11], "the root stands before the page");
  const requests: RevealRequest[] = [];
  const controller = createOpening({
    loadChannel: r.history.loadChannel,
    column: () => [],
    rows: (id) => rowsOf(r, id),
    floor: (id) => r.store.snapshot().history.floors.get(id),
    shown: () => channel,
    isLatest: () => true,
    isOpen: () => true,
    isListed: () => false,
    onInput: () => () => {},
    reveal: { to: (request) => void requests.push(request), cancel: () => {} },
    thread: NO_THREAD,
    clock: new ManualClock(),
  });
  await controller.run(opening(85));
  assert.equal(r.source.asked.length, 2, "the second page, which holds 85, was asked");
  assert.equal(requests[0]?.root, rowsOf(r, channel).find((x) => x.position === 85)?.key);
});

test("the same opening carried out twice (an effect that ran again) reveals once", async () => {
  const { world, opening: controller, page, release } = make();
  world.rows = [row(99)];
  world.floor = 99;
  world.pages = [page(70, 75), page(60, 65)];
  world.hold = true;
  const same = opening(72);
  const first = controller.run(same);
  await settle();
  const second = controller.run(same);
  await settle();
  release();
  await settle();
  release();
  await Promise.all([first, second]);
  assert.equal(world.requests.length, 1, "only the later run asks the list");
});

test("a hit on an old opening held below the floor loads the pages down to it [thread state 5]", async () => {
  // Held when the link says it is loaded, as an old thread's opening message is: its channel's floor is noted then.
  const r = rig({ loaded: false });
  await taken(r.link, r.store, delivered(message(A, 65)));
  await taken(r.link, r.store, { is: "loaded" });
  await settle();
  assert.equal(r.store.snapshot().history.floors.get(A), 100);
  const requests: RevealRequest[] = [];
  const controller = createOpening({
    loadChannel: r.history.loadChannel,
    column: () => [],
    rows: (id) => rowsOf(r, id),
    floor: (id) => r.store.snapshot().history.floors.get(id),
    shown: () => A,
    isLatest: () => true,
    isOpen: () => true,
    isListed: () => false,
    onInput: () => () => {},
    reveal: { to: (request) => void requests.push(request), cancel: () => {} },
    thread: NO_THREAD,
    clock: new ManualClock(),
  });
  await controller.run(opening(65));
  assert.equal(r.source.asked.length, 4, "the pages reached 65");
});
