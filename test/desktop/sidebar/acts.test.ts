/** The acts on the sections: one in flight, the rest in the order made, the sentences, Move Up and Down. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUESTS, type Sent } from "../../../desktop/host-interface.ts";
import {
  type Act,
  actQueue,
  channelMove,
  type End,
  endOf,
  moveStep,
} from "../../../desktop/pages/sidebar/model/acts.ts";
import { treeOf } from "../../../desktop/pages/sidebar/model/tree.ts";
import { channel, held, layout, section } from "./given.ts";

const QUEUED: Sent = { is: "queued", name: "01".repeat(16) };
const refused = (why: string): Sent => ({ is: "refused", why });
const TOO_MANY =
  "There are too many sections, or too many channels in sections. Remove some and try again.";
const NAME_RULE = "Use up to 64 characters, with no hidden characters.";
const CHANGED = "This section or channel changed on another device. Try again.";
const NOT_SAVED = "Pardner could not save the change. Try again.";
const NOT_CONNECTED = "Pardner is not connected. Try again in a moment.";
const OTHER = "Pardner could not make this change. Try again in a moment.";
const FAILED = "Pardner could not do this: an unexpected error. Try again.";

/** Lets every promise that can settle do so. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A queue over a fake host: `calls` records the acts, `script` gives the next answers (an `Error` is thrown), `hold` keeps the answers back. */
function rig() {
  const host = {
    calls: [] as Act[],
    answer: QUEUED as Sent,
    script: [] as (Sent | Error)[],
    current: true,
    held: undefined as (() => void) | undefined,
    holding: false,
  };
  const queue = actQueue({
    current: () => host.current,
    arrange: async (request) => {
      assert.equal(REQUESTS["sections:arrange"].arg.is(request), true, "the router takes the act");
      host.calls.push(request.act);
      if (host.holding) await new Promise<void>((resolve) => (host.held = resolve));
      const next = host.script.shift() ?? host.answer;
      if (next instanceof Error) throw next;
      return next;
    },
  });
  return { host, queue };
}

type Rig = ReturnType<typeof rig>;

/** `first` starts an act, held in the host; `body` makes more acts and nothing is sent; then the first is released and the queue runs to its end. */
async function overlapping({ host }: Rig, first: () => void, body: () => void) {
  host.holding = true;
  first();
  await settle();
  body();
  await settle();
  assert.equal(host.calls.length, 1, "nothing is sent while the first act is in flight");
  host.holding = false;
  host.held?.();
  await settle();
}

const created = (name: string): Act => ({ is: "new", name });
const dropped = (byte: number): Act => ({ is: "move", section: section(byte) });

test("an act is sent at once when none is in flight", () => {
  const r = rig();
  r.queue.make(dropped(1));
  assert.deepEqual(r.host.calls, [dropped(1)]);
});

test("an act made while another is in flight is sent in its turn", async () => {
  const r = rig();
  await overlapping(
    r,
    () => r.queue.make(created("n")),
    () => r.queue.make(created("b")),
  );
  assert.deepEqual(r.host.calls, [created("n"), created("b")]);
});

test("name then drop, and drop then name, go in the order made", async () => {
  const rename: Act = { is: "rename", section: section(1), name: "x" };
  const r = rig();
  await overlapping(
    r,
    () => r.queue.make(dropped(2)),
    () => {
      r.queue.make(rename);
      r.queue.make(dropped(1));
    },
  );
  assert.deepEqual(r.host.calls, [dropped(2), rename, dropped(1)]);
  const s = rig();
  await overlapping(
    s,
    () => s.queue.make(created("n")),
    () => {
      s.queue.make(dropped(1));
      s.queue.make(created("after"));
    },
  );
  assert.deepEqual(s.host.calls, [created("n"), dropped(1), created("after")]);
});

test("removes and moves made while a drop is in flight are all sent, none replacing another", async () => {
  const made: Act[] = [
    { is: "remove", section: section(2) },
    { is: "move-channel", channel: channel(3), section: section(2) },
    { is: "move-channel", channel: channel(4), section: section(1), before: channel(3) },
    dropped(2),
  ];
  const r = rig();
  await overlapping(
    r,
    () => r.queue.make(dropped(1)),
    () => {
      for (const act of made) r.queue.make(act);
    },
  );
  assert.deepEqual(r.host.calls, [dropped(1), ...made]);
});

test("each completion gets the end of its own act, once", async () => {
  const r = rig();
  r.host.script = [refused("bad-input"), QUEUED, refused("not-ready"), { is: "ended" }];
  const ends: [string, End][] = [];
  const end = (key: string) => (e: End) => void ends.push([key, e]);
  await overlapping(
    r,
    () => r.queue.make(created("a"), end("a")),
    () => {
      r.queue.make(created("b"), end("b"));
      r.queue.make({ is: "rename", section: section(1), name: "c" }, end("c"));
      r.queue.make(created("d"), end("d"));
    },
  );
  assert.deepEqual(ends, [
    ["a", { is: "not-made", sentence: NAME_RULE }],
    ["b", { is: "made" }],
    ["c", { is: "not-made" }],
    ["d", { is: "not-made", sentence: NOT_CONNECTED }],
  ]);
  assert.equal(r.queue.problem(), undefined, "an act with a completion leaves its sentence to it");
});

test("nothing is called while not current, and the act ends at once as not made", async () => {
  const r = rig();
  r.host.current = false;
  const ends: End[] = [];
  r.queue.show("A line");
  r.queue.make(created("x"), (end) => ends.push(end));
  r.queue.make(dropped(1));
  await settle();
  assert.deepEqual(r.host.calls, []);
  assert.deepEqual(ends, [{ is: "not-made" }]);
  assert.equal(r.queue.problem(), "A line", "a refused act takes no line away");
});

test("when the device stops being current the queue is dropped and each completion ends", async () => {
  const r = rig();
  const ends: End[] = [];
  await overlapping(
    r,
    () => r.queue.make(created("n")),
    () => {
      r.queue.make(created("b"), (end) => ends.push(end));
      r.queue.make(dropped(1));
      r.queue.make({ is: "rename", section: section(1), name: "c" }, (end) => ends.push(end));
      r.host.current = false;
    },
  );
  assert.deepEqual(r.host.calls, [created("n")]);
  assert.deepEqual(ends, [{ is: "not-made" }, { is: "not-made" }]);
  assert.equal(r.queue.problem(), undefined);
  r.host.current = true;
  r.queue.make(created("later"));
  assert.deepEqual(r.host.calls, [created("n"), created("later")], "none dropped one comes back");
});

test("a failed act ends as not made and lets the next one go", async () => {
  const r = rig();
  r.host.script = [new Error("Error invoking remote method")];
  const ends: End[] = [];
  await overlapping(
    r,
    () => r.queue.make(created("n"), (end) => ends.push(end)),
    () => r.queue.make(dropped(1)),
  );
  assert.deepEqual(r.host.calls, [created("n"), dropped(1)]);
  assert.deepEqual(ends, [{ is: "not-made", sentence: FAILED }]);
});

test("a host that throws before it answers ends the act the same way", async () => {
  const queue = actQueue({
    current: () => true,
    arrange: () => {
      throw new Error("no host");
    },
  });
  queue.make(dropped(1));
  await settle();
  assert.equal(queue.problem(), FAILED);
});

test("a completion that makes another act keeps the order", async () => {
  const r = rig();
  await overlapping(
    r,
    () => r.queue.make(created("a"), () => r.queue.make(created("c"))),
    () => r.queue.make(created("b")),
  );
  assert.deepEqual(r.host.calls, [created("a"), created("b"), created("c")]);
});

test("a refused act leaves its line until another act succeeds or is made", async () => {
  const r = rig();
  r.host.script = [refused("too-many"), refused("not-ready")];
  await overlapping(
    r,
    () => r.queue.make(dropped(1)),
    () => r.queue.make(dropped(2)),
  );
  assert.equal(r.queue.problem(), TOO_MANY, "not-ready adds no line and takes none away");
  r.queue.make(dropped(1));
  assert.equal(r.queue.problem(), undefined, "the next act clears the line");
});

test("an act's own success clears the line of a refusal before it", async () => {
  const r = rig();
  r.host.script = [refused("too-many"), QUEUED];
  await overlapping(
    r,
    () => r.queue.make(dropped(1)),
    () => r.queue.make(dropped(2)),
  );
  assert.equal(r.queue.problem(), undefined);
});

test("the line can be set and cleared, and each change is told to who listens", async () => {
  const r = rig();
  const told: (string | undefined)[] = [];
  const stop = r.queue.subscribe(() => told.push(r.queue.problem()));
  r.queue.show("A line");
  r.queue.show("A line");
  r.queue.clearProblem();
  r.queue.clearProblem();
  r.host.answer = { is: "ended" };
  r.queue.make(dropped(1));
  await settle();
  assert.deepEqual(told, ["A line", undefined, NOT_CONNECTED]);
  stop();
  r.queue.clearProblem();
  assert.equal(told.length, 3);
});

test("a name the router would refuse is told with the name's sentence, in its turn and unsent", async () => {
  // Sent, the link would answer `bad-input`; here the host refuses the shape before the link sees it.
  const long = "\u{1F600}".repeat(65);
  for (const act of [
    created(""),
    created(long),
    { is: "rename", section: section(1), name: "" },
  ] satisfies Act[]) {
    const r = rig();
    const ends: End[] = [];
    r.queue.make(act, (end) => ends.push(end));
    await settle();
    assert.deepEqual(r.host.calls, []);
    assert.deepEqual(ends, [{ is: "not-made", sentence: NAME_RULE }]);
  }
  const r = rig();
  const fits = created("\u{1F600}".repeat(64));
  r.queue.make(fits);
  assert.deepEqual(r.host.calls, [fits], "64 code points are 128 units and are sent");
});

test("each answer becomes a sentence or nothing", () => {
  const named = created("x");
  const renamed: Act = { is: "rename", section: section(1), name: "x" };
  const moved = dropped(1);
  const not = (sentence: string): End => ({ is: "not-made", sentence });
  assert.deepEqual(endOf(QUEUED, named), { is: "made" });
  assert.deepEqual(endOf(refused("not-ready"), named), { is: "not-made" });
  assert.deepEqual(endOf(refused("too-many"), named), not(TOO_MANY));
  assert.deepEqual(endOf(refused("bad-input"), named), not(NAME_RULE));
  assert.deepEqual(endOf(refused("bad-input"), renamed), not(NAME_RULE));
  assert.deepEqual(endOf(refused("bad-input"), moved), not(CHANGED));
  assert.deepEqual(endOf(refused("something-new"), moved), not(OTHER));
  assert.deepEqual(endOf({ is: "not-saved" }, moved), not(NOT_SAVED));
  assert.deepEqual(endOf({ is: "ended" }, moved), not(NOT_CONNECTED));
});

test("a name with a space at either end is told with the sentence about the space, and the others keep theirs", () => {
  const SPACE = "A name cannot start or end with a space.";
  const renamed = (name: string): Act => ({ is: "rename", section: section(1), name });
  const not = (sentence: string): End => ({ is: "not-made", sentence });
  for (const name of [" Work", "Work ", " "]) {
    assert.deepEqual(endOf(refused("bad-input"), created(name)), not(SPACE));
    assert.deepEqual(endOf(refused("bad-input"), renamed(name)), not(SPACE));
  }
  // Only U+0020 is what the rule refuses at an end; a space inside is fine, and another blank is a hidden character.
  for (const name of ["Work now", "\u{00a0}Work", "Work\t"]) {
    assert.deepEqual(endOf(refused("bad-input"), created(name)), not(NAME_RULE));
  }
  assert.deepEqual(
    endOf(refused("bad-input"), dropped(1)),
    not(CHANGED),
    "a move says nothing of names",
  );
});

test("Move Up and Move Down name a `before` among the shown neighbours", () => {
  // 7 is in the content and not held.
  const tree = treeOf(held(3, 4, 5), layout([0xa1, "Work", [3, 7, 4, 5]]));
  const moved = (byte: number, before?: number) => ({
    is: "move-channel",
    channel: channel(byte),
    section: section(0xa1),
    ...(before !== undefined && { before: channel(before) }),
  });
  assert.equal(moveStep(tree, channel(3), "up"), undefined);
  assert.equal(moveStep(tree, channel(5), "down"), undefined);
  assert.deepEqual(moveStep(tree, channel(4), "up"), moved(4, 3));
  assert.deepEqual(
    moveStep(tree, channel(3), "down"),
    moved(3, 5),
    "two below, the unheld skipped",
  );
  assert.deepEqual(moveStep(tree, channel(4), "down"), moved(4), "last");
  assert.equal(moveStep(tree, channel(7), "up"), undefined);
});

test("a channel under Channels, or alone in its section, has no step", () => {
  const tree = treeOf(held(3, 4, 5), layout([0xa1, "One", [5]]));
  for (const way of ["up", "down"] as const) {
    assert.equal(moveStep(tree, channel(3), way), undefined);
    assert.equal(moveStep(tree, channel(5), way), undefined);
  }
});

test("a held line stands as it was until every hold is over, then shows what it has become", async () => {
  const { queue } = rig();
  queue.show(NOT_SAVED);
  let changes = 0;
  queue.subscribe(() => changes++);
  const releases: (() => void)[] = [];
  const hold = () => queue.holdLine(new Promise((resolve) => releases.push(resolve)));
  hold();
  hold();
  queue.clearProblem();
  queue.show(OTHER);
  assert.equal(queue.problem(), NOT_SAVED);
  releases[0]?.();
  await settle();
  assert.deepEqual([queue.problem(), changes], [NOT_SAVED, 0], "the other hold stands");
  releases[1]?.();
  await settle();
  assert.deepEqual([queue.problem(), changes], [OTHER, 1]);
});

test("a `then` that throws leaves no queued act unsent, and its error is not swallowed", async () => {
  const { host, queue } = rig();
  // The runner fails a test on any rejection nothing handles: this one is expected, so it is taken here for as long as the test runs.
  const others = process.rawListeners("unhandledRejection") as ((reason: unknown) => void)[];
  process.removeAllListeners("unhandledRejection");
  const rejected: unknown[] = [];
  process.on("unhandledRejection", (reason) => rejected.push(reason));
  try {
    const thrown = new Error("then");
    host.holding = true;
    queue.make(channelMove(channel(1)), () => {
      throw thrown;
    });
    queue.make(channelMove(channel(2)));
    host.holding = false;
    await settle();
    host.held?.();
    await settle();
    assert.deepEqual(
      host.calls.map((act) => act.is === "move-channel" && act.channel),
      [channel(1), channel(2)],
    );
    assert.deepEqual(rejected, [thrown]);
  } finally {
    process.removeAllListeners("unhandledRejection");
    for (const listener of others) process.on("unhandledRejection", listener);
  }
});
