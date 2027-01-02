/**
 * The opening of a result that lies in a thread (#110, W3c; U4 cr3, the token after the await, and the first design 2.5): the thread is held, and only then, if the person is still
 * where the opening started, it opens in the side column at the message of the hit, whose row is marked when it lands; a typed word's thread opens in the conversation at its block. The history,
 * the thread's way and the shell's side column are stand-ins that the test drives: the real ones are in `thread-place.test.ts`, `copy-then-whole.test.ts` and the window tests. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type RevealedRow,
  type RevealRequest,
  TOP,
} from "../../../app/pages/shared/column/reveal.ts";
import type { Hex, Ref } from "../../../app/pages/shared/reading/ids.ts";
import { createMainSearch } from "../../../app/pages/shell/search/main.ts";
import type { Scope } from "../../../app/pages/shell/search/model.ts";
import {
  createMark,
  createOpening,
  type Drawn,
  MARK_CLASS,
  MARK_MS,
  type OpeningDeps,
} from "../../../app/pages/shell/search/opening.ts";
import type { Opening } from "../../../app/pages/shell/search/results.ts";
import type { ThreadWay } from "../../../app/pages/shell/search/thread-way.ts";
import { A, ALICE, B, FakeHost, fakeReading, ManualClock, nameOf, settle } from "./rig.ts";

const ROOT: Ref = { device: ALICE, name: nameOf(1) };
const KEY = ROOT.device + ROOT.name;

class Row implements RevealedRow {
  readonly classes = new Set<string>();
  readonly classList = {
    add: (name: string) => void this.classes.add(name),
    remove: (name: string) => void this.classes.delete(name),
  };
  get offsetWidth(): number {
    return 0;
  }
  get marked(): boolean {
    return this.classes.has(MARK_CLASS);
  }
}

/** `thread` is the key of the thread the result lies in, or `null` for a message of the channel's timeline. */
function opening(position: number, serial = 1, thread: string | null = KEY): Opening {
  return {
    serial,
    query: "alpha",
    result: {
      position,
      key: `${ALICE}${nameOf(position)}`,
      sender: ALICE,
      name: nameOf(position),
      channel: A,
      ...(thread !== null && { thread }),
      row: "text",
      time: 1_700_000_000_000 + position,
      snippet: "alpha",
    },
  };
}

/** The window's side of an opening of a thread: what the history, the reading and the side column do, and what the controller asked of them. */
function make(stand: Partial<OpeningDeps> = {}) {
  const world = {
    shown: A as Hex | undefined,
    latest: 1,
    open: true,
    listed: false,
    inputs: new Set<() => void>(),
    /** What the thread's way is once it is read. */
    way: { is: "session" } as ThreadWay | undefined,
    /** The loads of the history, and what each waits for. */
    loads: [] as { channel: Hex; root: Ref }[],
    hold: false,
    held: [] as (() => void)[],
    /** What was asked of the side column: the thread opened and the request it was given. */
    opened: [] as { channel: Hex; key: string; request: RevealRequest | undefined }[],
    cancelledInColumn: [] as RevealRequest[],
    /** What was asked of the conversation. */
    requests: [] as RevealRequest[],
    cancelled: [] as RevealRequest[],
    rows: [] as Drawn[],
    pages: 0,
  };
  const clock = new ManualClock();
  const controller = createOpening({
    loadChannel: async (_channel, settled) => {
      for (let i = 0; i < 3 && !settled(); i++) world.pages++;
      return true;
    },
    column: () => [],
    rows: () => world.rows,
    floor: () => 0,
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
    thread: {
      load: async (channel, root) => {
        world.loads.push({ channel, root });
        if (world.hold) await new Promise<void>((resolve) => world.held.push(resolve));
      },
      way: () => world.way,
      open: (channel, key, request) => void world.opened.push({ channel, key, request }),
      cancel: (request) => void world.cancelledInColumn.push(request),
    },
    clock,
    ...stand,
  });
  const release = () => {
    const held = world.held;
    world.held = [];
    for (const go of held) go();
  };
  const input = () => {
    for (const give of [...world.inputs]) give();
  };
  return { world, clock, controller, release, input };
}

const land = (request: RevealRequest | undefined, exact = true) => {
  const el = new Row();
  request?.landed?.(el, exact);
  return el;
};

test("a result of a thread waits until it is held, opens it in the side column at the hit's message, and marks the row that lands", async () => {
  const { world, clock, controller } = make();
  await controller.run(opening(5));
  assert.deepEqual(world.loads, [{ channel: A, root: ROOT }]);
  assert.equal(world.opened.length, 1);
  const [opened] = world.opened;
  assert.deepEqual(
    { channel: opened?.channel, key: opened?.key, message: opened?.request?.message },
    { channel: A, key: KEY, message: 5 },
  );
  assert.equal(opened?.request?.channel, A);
  assert.deepEqual(world.requests, [], "the conversation is asked nothing");
  const el = land(opened?.request);
  assert.equal(el.marked, true, "the row the thread's list lands on is marked");
  assert.deepEqual(clock.durations, [MARK_MS]);
  clock.fire();
  assert.equal(el.marked, false);
});

test("nothing opens or is revealed before the thread is loaded", async () => {
  const { world, controller, release } = make();
  world.hold = true;
  const run = controller.run(opening(5));
  await settle();
  assert.deepEqual(world.opened, []);
  release();
  await run;
  assert.equal(world.opened.length, 1);
});

test("U4 cr3: the person who left the channel, opened another result or closed the search while the thread loads is not pulled back", async () => {
  const cases: [string, (w: ReturnType<typeof make>) => void][] = [
    [
      "the channel was left",
      ({ world }) => {
        world.shown = B;
      },
    ],
    [
      "the board stands in the column",
      ({ world }) => {
        world.shown = undefined;
      },
    ],
    [
      "another result was opened",
      ({ world }) => {
        world.latest = 2;
      },
    ],
    [
      "the search closed",
      ({ world }) => {
        world.open = false;
      },
    ],
    [
      "the results list is shown again",
      ({ world }) => {
        world.listed = true;
      },
    ],
    ["the reader pressed a key", ({ input }) => input()],
  ];
  for (const [what, change] of cases) {
    const rig = make();
    rig.world.hold = true;
    const run = rig.controller.run(opening(5));
    await settle();
    change(rig);
    rig.release();
    await run;
    assert.deepEqual(rig.world.opened, [], `${what}: no thread opens`);
    assert.deepEqual(rig.world.requests, [], `${what}: the conversation is not asked`);
    assert.equal(rig.world.inputs.size, 0, `${what}: nothing listens any more`);
  }
});

test("a newer opening ends the thread's, which then opens nothing", async () => {
  const { world, controller, release } = make();
  world.hold = true;
  const first = controller.run(opening(5, 1));
  await settle();
  world.latest = 2;
  const second = controller.run(opening(6, 2, null));
  await settle();
  release();
  await Promise.all([first, second]);
  assert.deepEqual(world.opened, []);
});

test("a row near the hit is not marked, and the hit's own is when it comes in its place", async () => {
  const { world, clock, controller } = make();
  await controller.run(opening(5));
  const request = world.opened[0]?.request;
  assert.equal(land(request, false).marked, false);
  assert.equal(clock.sleeping, 0);
  assert.equal(world.inputs.size, 0, "the list listens for the reader from here on");
  assert.equal(land(request).marked, true);
});

test("the mark goes to the row that takes the marked one's place, and is shown once", async () => {
  const { world, clock, controller } = make();
  await controller.run(opening(5));
  const request = world.opened[0]?.request;
  const copied = land(request);
  const whole = land(request);
  assert.deepEqual([copied.marked, whole.marked], [false, true]);
  clock.fire();
  assert.equal(whole.marked, false);
  assert.equal(land(request).marked, false, "a row that comes after the mark's time is not marked");
});

test("a mark of a thread's own window, which no opening ends, is shown once too, and none after it is taken off", () => {
  const clock = new ManualClock();
  const mark = createMark(clock);
  const [near, hit, later, last] = [new Row(), new Row(), new Row(), new Row()];
  mark.landed(near, false);
  mark.landed(hit, true);
  assert.deepEqual([near.marked, hit.marked], [false, true]);
  clock.fire();
  mark.landed(later, true);
  assert.deepEqual([hit.marked, later.marked], [false, false]);
  const other = createMark(clock);
  other.landed(hit, true);
  other.off();
  other.landed(last, true);
  assert.deepEqual([hit.marked, last.marked], [false, false]);
});

test("a row that lands after the search closed or another result was opened is not marked", async () => {
  const closed = make();
  await closed.controller.run(opening(5));
  const marked = land(closed.world.opened[0]?.request);
  closed.world.open = false;
  closed.controller.refresh();
  assert.equal(marked.marked, false, "closing the search takes the mark off");
  assert.equal(land(closed.world.opened[0]?.request).marked, false);
  const newer = make();
  await newer.controller.run(opening(5));
  newer.world.latest = 2;
  await newer.controller.run(opening(6, 2));
  assert.equal(land(newer.world.opened[0]?.request).marked, false);
  assert.equal(land(newer.world.opened[1]?.request).marked, true, "the newer one's is");
});

test("a title's result opens the thread from its start, with no mark", async () => {
  const { world, controller } = make({});
  const titled = opening(5);
  const places: unknown[] = [];
  const rig = make({
    thread: {
      load: async () => {},
      way: () => ({ is: "session" }),
      open: (_channel, _key, request, place) => {
        places.push({ root: request.root, words: request.words, place });
        return true;
      },
      cancel: () => {},
    },
  });
  const title = { ...titled, result: { ...titled.result, title: true as const } };
  await rig.controller.run(title);
  await rig.controller.run(titled);
  const place = { position: titled.result.position, exact: true, words: titled.query };
  assert.deepEqual(places, [
    { root: TOP, words: undefined, place: { position: 0, exact: false } },
    { root: undefined, words: titled.query, place },
  ]);
  await controller.run(title);
  assert.equal(land(world.opened[0]?.request).marked, false);
});

test("a thread the reading holds nothing of after the load opens nothing", async () => {
  const { world, controller } = make();
  world.way = undefined;
  await controller.run(opening(5));
  assert.deepEqual(world.opened, []);
  assert.deepEqual(world.requests, []);
  assert.equal(world.inputs.size, 0, "the run listens to nothing any more");
});

test("a typed word's thread opens in the conversation, at its block, marked", async () => {
  const { world, clock, controller } = make();
  world.way = { is: "word", position: 1 };
  world.rows = [
    { position: 1, key: "word-key" },
    { position: 9, key: "k9" },
  ];
  await controller.run(opening(5));
  assert.deepEqual(world.opened, [], "no side column is asked: a word has no panel");
  assert.equal(world.requests.length, 1);
  assert.deepEqual(
    { channel: world.requests[0]?.channel, root: world.requests[0]?.root },
    { channel: A, root: "word-key" },
  );
  assert.equal(land(world.requests[0]).marked, true);
  assert.deepEqual(clock.durations, [MARK_MS]);
});

test("a typed word's thread opened after the person left the channel while it loaded reveals nothing", async () => {
  const { world, controller, release } = make();
  world.way = { is: "word", position: 1 };
  world.rows = [{ position: 1, key: "word-key" }];
  world.hold = true;
  const run = controller.run(opening(5));
  await settle();
  world.shown = B;
  release();
  await run;
  assert.deepEqual(world.requests, []);
  assert.deepEqual(world.opened, []);
});

test("what an opening of a thread asked of the side column and no list took goes back when it ends before landing", async () => {
  const { world, controller, input } = make();
  await controller.run(opening(5));
  const request = world.opened[0]?.request;
  input();
  assert.deepEqual(world.cancelledInColumn, [request]);
  assert.deepEqual(world.cancelled, [], "the conversation's list is not asked to let anything go");
  // A request a list took is not taken back again.
  const taken = make();
  await taken.controller.run(opening(5));
  land(taken.world.opened[0]?.request);
  taken.input();
  assert.deepEqual(taken.world.cancelledInColumn, []);
});

test("a result of the timeline loads no thread", async () => {
  const { world, controller } = make();
  world.rows = [{ position: 5, key: "k5" }];
  await controller.run(opening(5, 1, null));
  assert.deepEqual(world.loads, []);
  assert.deepEqual(world.opened, []);
  assert.equal(world.requests[0]?.root, "k5");
});

test("a thread named by a key that is no reference opens nothing", async () => {
  const { world, controller } = make();
  await controller.run(opening(5, 1, "not-a-key"));
  assert.deepEqual(world.loads, []);
  assert.deepEqual(world.opened, []);
});

test("the same result opened again opens the thread again, with a request of its own", async () => {
  const { world, controller } = make();
  await controller.run(opening(5, 1));
  world.latest = 2;
  await controller.run(opening(5, 2));
  assert.equal(world.opened.length, 2);
  assert.notEqual(world.opened[0]?.request, world.opened[1]?.request);
});

/** The window's own wiring of the opening over the real stores (`shell/opening.ts`), the thread's load held by the test. */
function wired() {
  const host = new FakeHost();
  const search = createMainSearch(
    { host, reading: fakeReading(), now: () => 1000 },
    new ManualClock(),
  );
  const { results } = search;
  const inThread: Scope = { is: "thread", channel: A, root: ROOT };
  const rig = make({
    isLatest: results.isLatest,
    isOpen: () => search.search.snapshot().isOpen,
    isListed: () => results.snapshot().isListed,
  });
  rig.world.hold = true;
  results.subscribe(rig.controller.refresh);
  // The thread's own search, its list in the panel.
  search.thread.open(inThread);
  search.thread.field.setText("alpha");
  search.thread.field.returnPressed();
  assert.equal(results.snapshot().isListedInPanel, true);
  const result = opening(5).result;
  results.open(result);
  const asked = results.snapshot().opening as Opening;
  const run = rig.controller.run(asked);
  return { ...rig, search, results, run };
}

test("W4 fix 5: a result opened from the thread's panel list, then Return before the thread has loaded: the key ends the opening first, so nothing opens and nothing is held for the list", async () => {
  const { world, input, release, search, results, run } = wired();
  await settle();
  input(); // the keydown of the Return reaches the opening's listener before the field's handler
  search.thread.field.returnPressed();
  assert.equal(results.snapshot().isListedInPanel, true, "the list shows again");
  release();
  await run;
  assert.deepEqual(world.opened, []);
  assert.deepEqual(world.requests, []);
  assert.equal(world.inputs.size, 0, "nothing listens any more");
});

test("the row that holds the hit is asked with the words searched, so that its step opens and marks them", async () => {
  const { world, controller } = make();
  await controller.run(opening(5));
  assert.equal(world.opened[0]?.request?.words, "alpha");
});

test("a long query is passed to a thread's window cut to what its contract takes", async () => {
  const taken: (string | undefined)[] = [];
  const rig = make({
    thread: {
      load: async () => {},
      way: () => ({ is: "session" }),
      open: (_channel, _key, _request, at) => {
        taken.push(at.words);
        return true;
      },
      cancel: () => {},
    },
  });
  await rig.controller.run({ ...opening(5), query: "a".repeat(500) });
  assert.deepEqual(taken, ["a".repeat(200)]);
});

test("a thread with a window of its own takes the position of the hit, and the opening ends there (#115)", async () => {
  const taken: unknown[] = [];
  const rig = make({
    thread: {
      load: async () => {},
      way: () => ({ is: "session" }),
      open: (channel, key, request, at) => {
        taken.push({ channel, key, message: request.message, at });
        return true;
      },
      cancel: () => {},
    },
  });
  await rig.controller.run(opening(5));
  assert.deepEqual(taken, [
    { channel: A, key: KEY, message: 5, at: { position: 5, exact: true, words: "alpha" } },
  ]);
  assert.equal(rig.world.inputs.size, 0, "nothing waits for the reader's input");
});
