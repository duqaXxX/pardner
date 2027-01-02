/**
 * The notifier (menu bar item design 4 and 7): the gate that tells the start set from a live message,
 * adoption of what macOS still shows, the order of a raise and a `gone`, the requests answered whose bot has not settled them, the settings,
 * and the gate of the paired screen. Over the real reading store, with a stand-in for the host's notification calls: no macOS, no
 * window. The notification centre's own side (permission, a press on a notification) is the main process's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ArgOf,
  type Channel,
  type DeviceRow,
  type DevicesState,
  type Events,
  REQUESTS,
} from "../../../app/host-interface.ts";
import { startNotifier } from "../../../app/pages/menu-panel/model/notifier.ts";
import type { NotifyPrefs } from "../../../app/pages/shared/notify.ts";
import { busy } from "../../../app/pages/shared/reading/naming.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import { tick } from "../../support/tick.ts";
import { fakeLink, taken } from "../reading/fake-link.ts";
import { hexOf } from "../reading/fixtures.ts";
import {
  ALICE,
  BOT,
  BOT_ID,
  bash,
  type Deck,
  keyOf,
  ONE,
  ONE_ID,
  question,
  type Ref,
  shell,
  TWO,
} from "../requests/deck.ts";
import { COMMAND } from "../requests/rig.ts";
import { ChecksDeck, pull, repository } from "./checks-deck.ts";

type Note = ArgOf<"notify:show">;

const ALICE_ID = hexOf(ALICE, 32);
/** The channel a test's last request goes to: once it is raised, every pass before it has run. */
const LAST = 0x77;

const row = (id: string, kind: "app" | "bot"): DeviceRow => ({
  id,
  kind,
  shortForm: "",
  adder: { is: "none" },
  position: 0,
  active: true,
  isThisMac: kind === "app",
  addedWhileRemoving: false,
  isEarlierKeys: false,
});

const devices: DevicesState = {
  rows: [row(ALICE_ID, "app"), row(BOT_ID, "bot")],
  pendingEntry: false,
  removing: [],
  seenTogether: true,
  notes: {},
  avatars: {},
  cards: {},
};

const permission = { type: "permission", allow: true } as const;

/** What the router takes: an argument of another shape would be refused. */
const fits = (channel: Channel, argument: unknown) =>
  assert.ok(REQUESTS[channel].arg?.is(argument), `${channel} refuses the argument`);

function rig(list: DevicesState = devices) {
  const link = fakeLink();
  const reading = startReading(link.host, { messages: true });
  link.devices(list);

  const deck = new ChecksDeck();
  let fed = 0;

  let gate: Events["link:gate"] | undefined = "paired";
  const linkListeners = new Set<() => void>();
  const linkStore = {
    get: () => ({ gate, devices: list }),
    subscribe: (listener: () => void) => {
      linkListeners.add(listener);
      return () => void linkListeners.delete(listener);
    },
  };
  const moved = () => {
    for (const listener of [...linkListeners]) listener();
  };

  const prefs: NotifyPrefs = {
    notifications: true,
    notifyWaiting: true,
    notifyDone: true,
    notifyChecks: true,
  };

  /** What the main process was asked to show and to remove, and what is on screen after both. */
  const added: Note[] = [];
  const removed: string[] = [];
  const visible = new Set<string>();
  const centre = {
    delivered: [] as string[],
    reads: 0,
    /** The next `show`s answer only when `release` is called. */
    holds: false,
    refuses: false,
    /** The next `show` throws before it shows anything. */
    throwsOnce: false,
    release: [] as (() => void)[],
    /** The next read of the delivered ones answers only when `release` is called. */
    holdsDelivered: false,
  };

  const notifier = startNotifier({
    host: {
      showNotification: (note) => {
        fits("notify:show", note);
        if (centre.throwsOnce) {
          centre.throwsOnce = false;
          throw new Error("a broken show");
        }
        if (centre.refuses) return Promise.reject(new Error("refused"));
        added.push(note);
        const shown = () => {
          visible.add(note.id);
          return undefined;
        };
        if (!centre.holds) return Promise.resolve(shown());
        return new Promise<undefined>((resolve) => centre.release.push(() => resolve(shown())));
      },
      removeNotifications: ({ ids }) => {
        fits("notify:remove", { ids });
        removed.push(...ids);
        for (const id of ids) visible.delete(id);
        return Promise.resolve(undefined);
      },
      deliveredNotifications: () => {
        centre.reads++;
        const ids = [...centre.delivered];
        if (!centre.holdsDelivered) return Promise.resolve(ids);
        return new Promise<string[]>((resolve) => centre.release.push(() => resolve(ids)));
      },
    },
    reading,
    link: linkStore,
    prefs: () => prefs,
  });

  /** The messages of the deck not yet delivered, as one delivery. */
  async function feed(): Promise<void> {
    const views = deck.views.slice(fed);
    fed = deck.views.length;
    await taken(link, reading, { is: "delivered", views: views as never });
    await tick();
  }
  async function tell(is: "loaded" | "settled" | "states" | "reset" | "unreached"): Promise<void> {
    // `loaded` carries each channel's newest header, as the link tells it.
    const heads = new Map(
      (deck.views as { channel: Uint8Array; position?: number }[]).flatMap((v) =>
        v.position === undefined
          ? []
          : [[Buffer.from(v.channel).toString("hex"), v.position] as const],
      ),
    );
    await taken(
      link,
      reading,
      (is === "loaded" ? { is, value: { heads, passed: heads } } : { is }) as never,
    );
    await tick();
  }
  /** Delivers `views` again, as a new connection's start set does. */
  async function again(views: Deck["views"]): Promise<void> {
    await taken(link, reading, { is: "delivered", views: views as never });
    await tick();
  }

  /** The link lets go of every message of ONE, as of a thread marked `Done`. */
  async function drop(): Promise<void> {
    const messages = reading.snapshot().reading.channels.get(ONE_ID)?.messages ?? [];
    const gone = messages.map(({ sender, name }) => ({
      device: Buffer.from(sender, "hex"),
      name: Buffer.from(name, "hex"),
    }));
    const value = { channel: Buffer.from(ONE_ID, "hex"), gone };
    await taken(link, reading, { is: "dropped", value } as never);
    await tick();
  }

  const id = (request: Ref, root: Ref, channel = ONE) =>
    `${hexOf(channel, 32)}/${keyOf(root)}/${keyOf(request)}`;

  /** A session that waits on `request`, delivered. */
  async function waiting(
    request: object = bash("npm run deploy"),
    seconds = 600,
    channel = ONE,
  ): Promise<{ root: Ref; request: Ref; id: string }> {
    const root = deck.prompt("deploy", channel, seconds);
    deck.start(root, channel, seconds + 1);
    const ref = deck.request(request, root, channel, seconds + 2);
    await feed();
    return { root, request: ref, id: id(ref, root, channel) };
  }

  return {
    deck,
    notifier,
    reading,
    added,
    removed,
    visible,
    centre,
    prefs,
    feed,
    again,
    drop,
    id,
    waiting,
    ids: () => added.map((note) => note.id),
    /** The start as the link tells it: its set answered, then every open thread on screen. */
    async load() {
      await tell("loaded");
      await tell("settled");
      await tell("states");
    },
    /** The start as the device's copy tells it, before the relay is there. */
    async copied() {
      await taken(link, reading, { is: "loaded" });
      await taken(link, reading, { is: "states" });
      await tick();
    },
    /** After `copied`, the relay's pass: what came since the copy is still to come. */
    passed: () => tell("loaded"),
    settled: () => tell("settled"),
    /** The start set alone: the open threads are still to come. */
    async loadedAlone() {
      await tell("loaded");
      await tell("settled");
    },
    reset: () => tell("reset"),
    /** Every open thread is on screen, after `loadedAlone`. */
    states: () => tell("states"),
    unreached: () => tell("unreached"),
    async gate(next: Events["link:gate"]) {
      gate = next;
      moved();
      await tick();
    },
    /** What became of a request, as the bot says it: withdrawn or answered. */
    async say(body: object, at: { re: Ref; root: Ref }, seconds = 700) {
      deck.send("outcome", ONE, BOT, body, seconds, { re: at.re, thread: at.root });
      await feed();
    },
    /** alice's reply to a request, from this Mac or another. */
    async reply(found: { request: Ref; root: Ref }, seconds = 700): Promise<Ref> {
      const ref = deck.send("decision", ONE, ALICE, { answer: permission }, seconds, {
        to: BOT,
        re: found.request,
        thread: found.root,
      });
      await feed();
      return ref;
    },
  };
}

type Rig = ReturnType<typeof rig>;

/** A rig whose start set is answered. */
async function open(): Promise<Rig> {
  const r = rig();
  await r.load();
  return r;
}

const doneId = `done/${ONE_ID}/${hexOf(1, 48)}/00000000-0000-4000-8000-000000000000`;

// MARK: the gate

test("the start set raises nothing and a live request after it does", async () => {
  const r = rig();
  await r.waiting(bash("ls"), 0);
  await r.load();
  const live = await r.waiting();
  assert.deepEqual(r.ids(), [live.id]);
  assert.deepEqual([...r.notifier.raised], [keyOf(live.request)]);
});

test("a notification names a bot known only by its pairing label, in quotes", async () => {
  const r = rig({
    ...devices,
    rows: [row(ALICE_ID, "app"), { ...row(BOT_ID, "bot"), label: "studio" }],
  });
  await r.load();
  await r.waiting();
  assert.match(r.added[0]?.subtitle ?? "", /\u201cstudio\u201d \u00b7 #/);
});

test("a pass runs when the start set is answered with no message after it", async () => {
  const r = rig();
  await r.waiting(bash("ls"), 0);
  assert.equal(r.centre.reads, 0, "the gate waits for the start set");
  await r.load();
  assert.equal(r.centre.reads, 1, "the gate opened and adopted");
});

test("a first dial that fails keeps the gate closed until the start set", async () => {
  const r = rig();
  await r.unreached();
  await r.waiting(bash("ls"), 0);
  assert.equal(r.centre.reads, 0);
  await r.load();
  const live = await r.waiting(bash("ls"), 900, LAST);
  assert.deepEqual(r.ids(), [live.id]);
});

test("an incarnation change keeps the gate open", async () => {
  const r = await open();
  await r.again([{ do: "incarnation", changed: true, first: false } as never]);
  assert.equal(r.reading.snapshot().history.loaded, false);
  const live = await r.waiting();
  assert.deepEqual(r.ids(), [live.id]);
});

// MARK: a reset

test("a reset removes nothing and raises nothing until the start set again", async () => {
  const r = rig();
  const kept = await r.waiting(bash("ls"), 0);
  const answered = await r.waiting(bash("ls"), 10);
  r.centre.delivered = [kept.id, answered.id];
  await r.load();
  assert.deepEqual([...r.notifier.raised], [keyOf(kept.request), keyOf(answered.request)]);
  await r.reset();
  await r.waiting(bash("ls"), 2000);
  assert.deepEqual(r.removed, []);
  assert.deepEqual(r.added, []);
  assert.deepEqual([...r.notifier.raised], [keyOf(kept.request), keyOf(answered.request)]);
});

test("a reset during a show keeps the notification of a request still open", async () => {
  const r = await open();
  r.centre.holds = true;
  const found = await r.waiting();
  await r.reset();
  for (const release of r.centre.release) release();
  await tick();
  assert.ok(r.visible.has(found.id));
  assert.ok(
    r.notifier.raised.has(keyOf(found.request)),
    "an empty reading is not the request gone",
  );
  await r.again(r.deck.views);
  await r.load();
  assert.deepEqual(r.removed, []);
  assert.ok(r.visible.has(found.id));
  assert.ok(r.notifier.raised.has(keyOf(found.request)));
});

test("a reset during a show, and a start set without the request, removes it", async () => {
  const r = await open();
  r.centre.holds = true;
  const found = await r.waiting();
  await r.reset();
  await r.again([]);
  await r.load();
  for (const release of r.centre.release) release();
  await tick();
  assert.ok(r.removed.includes(found.id));
  assert.equal(r.notifier.raised.size, 0);
});

test("after a reset the next start set adopts again and absence is gone", async () => {
  const r = rig();
  const first = await r.waiting(bash("ls"), 0);
  await r.load();
  await r.reset();
  await r.waiting(bash("ls"), 50, TWO);
  r.centre.delivered = [first.id];
  await r.load();
  assert.ok(r.removed.includes(first.id));
  assert.equal(r.notifier.raised.has(keyOf(first.request)), false);
  assert.deepEqual(r.added, []);
});

// MARK: leaving the paired screen

test("leaving the paired screen removes the request notifications and forgets them", async () => {
  const r = rig();
  // One macOS shows that the notifier does not hold, and a Work done, which stays.
  const stale = await r.waiting(bash("ls"), 10, TWO);
  await r.load();
  const live = await r.waiting();
  r.centre.delivered = [stale.id, doneId];
  await r.gate("not-ready");
  assert.deepEqual(r.removed, [live.id, stale.id]);
  assert.equal(r.notifier.raised.size, 0);
  assert.equal(r.notifier.settling.size, 0);
});

test("leaving the paired screen forgets the requests waiting for the bot", async () => {
  const r = await open();
  const found = await r.waiting();
  await r.reply(found);
  assert.ok(r.notifier.settling.has(keyOf(found.request)));
  await r.gate("not-ready");
  assert.equal(r.notifier.settling.size, 0);
});

test("a show in flight when the paired screen is left is followed by its removal", async () => {
  const r = await open();
  r.centre.holds = true;
  const found = await r.waiting();
  await r.gate("not-ready");
  assert.deepEqual(r.removed, [found.id], "asked after the show, which the main process waits for");
  assert.equal(r.notifier.raised.size, 0);
});

test("a gate that is starting ends no pairing: the link's process coming back", async () => {
  const r = await open();
  const found = await r.waiting();
  r.centre.delivered = [found.id];
  await r.gate("starting");
  assert.deepEqual(r.removed, []);
  assert.ok(r.notifier.raised.has(keyOf(found.request)));
  await r.gate("not-ready");
  assert.deepEqual(r.removed, [found.id, found.id], "raised, then delivered");
});

test("a pairing that ends and starts again before the delivered list answers keeps it", async () => {
  const r = await open();
  r.centre.delivered = [`${ONE_ID}/${hexOf(1, 48)}/${hexOf(2, 48)}`];
  const left = r.gate("not-ready");
  void r.gate("paired");
  await left;
  assert.deepEqual(r.removed, []);
});

// MARK: the settings

test("a request that waits again with Waiting for you off is not raised when it comes back", async () => {
  const r = await open();
  const found = await r.waiting();
  const asked = [...r.deck.views];
  await r.reply(found);
  r.prefs.notifyWaiting = false;
  await r.reset();
  await r.again(asked);
  await r.load();
  assert.equal(r.notifier.settling.has(keyOf(found.request)), false);
  r.prefs.notifyWaiting = true;
  const last = await r.waiting(bash("ls"), 900, LAST);
  assert.deepEqual(r.ids(), [found.id, last.id]);
});

/** Sends the bot's mark that a work of the thread `root` has ended. */
function endWork(r: Rig, root: Ref, seconds: number, durationMs?: number) {
  const done = durationMs === undefined ? {} : { durationMs };
  r.deck.send("work-done", ONE, BOT, done, seconds, { thread: root });
}

test("the settings are read at each raise", async () => {
  const r = await open();
  /** A session that starts and then ends: the end of its work. */
  const work = async (seconds: number) => {
    const root = r.deck.prompt("work", ONE, seconds);
    r.deck.start(root, ONE, seconds + 1);
    await r.feed();
    r.deck.answer(root, root, ONE, seconds + 50);
    endWork(r, root, seconds + 51);
    await r.feed();
  };
  r.prefs.notifyWaiting = false;
  await r.waiting();
  await work(700);
  assert.equal(r.added.length, 1);
  assert.ok(r.added[0]?.body.startsWith("Done"), "Waiting for you is off, Work done is on");
  r.prefs.notifications = false;
  r.prefs.notifyWaiting = true;
  await r.waiting(bash("ls"), 800);
  await work(900);
  r.prefs.notifications = true;
  r.prefs.notifyDone = false;
  await work(950);
  assert.equal(r.added.length, 1, "with Notifications off, neither kind is raised");
  const last = await r.waiting(bash("ls"), 1000, LAST);
  assert.deepEqual(r.ids().slice(1), [last.id]);
});

test("nothing is raised outside the paired screen", async () => {
  const r = await open();
  await r.gate("starting");
  await r.waiting();
  await r.gate("paired");
  const last = await r.waiting(bash("ls"), 700, LAST);
  assert.deepEqual(r.ids(), [last.id]);
});

// Advisory vvg6, F35: one change that fails does not keep the other changes of its pass from being applied.
test("a request whose show throws leaves the others of its pass raised, and the error is thrown after them", async (t) => {
  // The throw has no caller there (the batch waited for its digests): the test runner's own handler would fail the test, so it is set aside for this one.
  const runners = process.listeners("unhandledRejection");
  const rejected: unknown[] = [];
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", (error) => rejected.push(error));
  t.after(() => {
    process.removeAllListeners("unhandledRejection");
    for (const listener of runners) process.on("unhandledRejection", listener);
  });
  const r = await open();
  const [first, second] = [r.deck.prompt("one", ONE, 600), r.deck.prompt("two", ONE, 610)];
  for (const root of [first, second]) {
    r.deck.start(root, ONE, 700);
    r.deck.request(bash("npm run deploy"), root, ONE, 701);
  }
  r.centre.throwsOnce = true;
  // Its own wait never ends: the throw comes before the store tells the one that waits for the delivery.
  void r.feed();
  // The digests of the prompts are made off the main thread: wait on the error, with a bound.
  for (let waited = 0; rejected.length === 0 && waited < 5000; waited += 5)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(rejected, [new Error("a broken show")]);
  assert.equal(r.added.length, 1, "the second request is raised");
  assert.equal(r.notifier.raised.size, 2, "both are kept for their removal");
});

// Review of advisory vvg6, finding 2: a thread that cannot be judged is not lost with no trace.
test("a thread that cannot be judged leaves the others of its pass raised, and its error is thrown after them", async (t) => {
  // The throw has no caller there (the batch waited for its digests): the test runner's own handler would fail the test, so it is set aside for this one.
  const runners = process.listeners("unhandledRejection");
  const rejected: unknown[] = [];
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", (error) => rejected.push(error));
  t.after(() => {
    process.removeAllListeners("unhandledRejection");
    for (const listener of runners) process.on("unhandledRejection", listener);
  });
  const r = await open();
  const broken = r.deck.prompt("one", ONE, 600);
  r.deck.start(broken, ONE, 601);
  r.deck.request(bash("npm run deploy"), broken, ONE, 602);
  const second = r.deck.prompt("two", ONE, 610);
  r.deck.start(second, ONE, 611);
  r.deck.request(bash("npm run deploy"), second, ONE, 612);
  const snapshot = r.reading.snapshot;
  r.reading.snapshot = () => {
    const now = snapshot();
    const channel = now.reading.channels.get(ONE_ID);
    const thread = channel?.threads.get(keyOf(broken));
    if (!channel || !thread) return now;
    const threads = new Map(channel.threads);
    threads.set(
      keyOf(broken),
      Object.defineProperty({ ...thread }, "items", {
        get() {
          throw new Error("a thread that cannot be judged");
        },
      }),
    );
    return {
      ...now,
      reading: { ...now.reading, channels: new Map([[ONE_ID, { ...channel, threads }]]) },
    };
  };
  void r.feed();
  for (let waited = 0; rejected.length === 0 && waited < 5000; waited += 5)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(rejected, [new Error("a thread that cannot be judged")]);
  assert.equal(r.added.length, 1, "the other thread's request is raised");
});

test("a show the main process refuses leaves nothing raised", async () => {
  const r = await open();
  r.centre.refuses = true;
  const found = await r.waiting();
  assert.equal(r.notifier.raised.size, 0);
  await r.say({ withdrawn: true }, { re: found.request, root: found.root });
  assert.deepEqual(r.removed, []);
});

// MARK: what a notification says

test("a permission request's notification has its session, chip, bot, channel and command", async () => {
  const r = await open();
  const found = await r.waiting();
  assert.deepEqual(r.added, [
    {
      id: found.id,
      group: `${ONE_ID}/${keyOf(found.root)}`,
      title: "deploy",
      subtitle: "Needs approval · 03030303 · #11111111",
      body: "Bash npm run deploy",
    },
  ]);
});

test("a permission's notification says what it does not show before a command, and after a tool that stands alone", async () => {
  const input = (toolName: string, fields: object, more: object = {}) => ({
    type: "permission",
    toolName,
    input: fields,
    ...more,
  });
  const cases: [object, string, string][] = [
    [
      input("ExitPlanMode", { plan: "p" }, { plan: "p" }),
      "Ready? \u00b7 then bypass",
      "ExitPlanMode \u00b7 then bypass \u00b7 +1 more: plan",
    ],
    [input("mcp__x__run", { a: 1, b: 2 }), "Ask", "mcp__x__run \u00b7 +2 more: a, b"],
    [
      input("Bash", { command: "npm test", dangerouslyDisableSandbox: true }, { subject: COMMAND }),
      "Ask",
      "Bash \u00b7 +1 more: dangerouslyDisableSandbox \u00b7 npm test",
    ],
  ];
  for (const [request, title, body] of cases) {
    const r = await open();
    const root = r.deck.prompt("deploy", ONE, 600);
    r.deck.start(root, ONE, 601);
    r.deck.send("request", ONE, BOT, { at: 0, request, title }, 602, { re: root, thread: root });
    await r.feed();
    assert.deepEqual(
      r.added.map((note) => note.body),
      [body],
    );
  }
});

test("a permission's notification shows the input the bot named, a notebook's file too", async () => {
  const input = (toolName: string, fields: object, subject?: object | null) => ({
    type: "permission",
    toolName,
    input: fields,
    ...(subject !== undefined && { subject }),
  });
  const notebook = { key: "notebook_path", is: "file", quiet: [] };
  const run = { key: "line", is: "command", quiet: ["summary"] };
  const cell = { notebook_path: "/tmp/n.ipynb", new_source: "x" };
  const cases: [object, string][] = [
    [
      input("NotebookEdit", cell, notebook),
      "NotebookEdit \u00b7 +1 more: new_source \u00b7 /tmp/n.ipynb",
    ],
    [input("NotebookEdit", cell), "NotebookEdit \u00b7 +2 more: new_source, notebook_path"],
    [input("run", { line: "a\nb", summary: "s" }, run), "run a \u21b5 b"],
    [input("Bash", { command: "ls" }, null), "Bash \u00b7 +1 more: command"],
    [input("Bash", { command: "ls", description: "d" }, COMMAND), "Bash ls"],
  ];
  for (const [request, body] of cases) {
    const r = await open();
    const root = r.deck.prompt("deploy", ONE, 600);
    r.deck.start(root, ONE, 601);
    r.deck.send("request", ONE, BOT, { at: 0, request, title: "Ask" }, 602, {
      re: root,
      thread: root,
    });
    await r.feed();
    assert.deepEqual(
      r.added.map((note) => note.body),
      [body],
    );
  }
});

test("a shell command, a question and a held reply each say what they ask", async () => {
  const r = await open();
  await r.waiting(shell("make test"), 600);
  await r.waiting(question("Which?"), 700);
  const other = r.deck.prompt("build the app", ONE, 750);
  r.deck.start(other, ONE, 751);
  await r.waiting(
    { type: "hold", other: { channel: ONE_ID, thread: keyOf(other) }, link: "thread `x`" },
    800,
  );
  assert.deepEqual(
    r.added.map((note) => note.subtitle),
    ["Needs approval", "Asked you", "Asks to send"].map((chip) => `${chip} · 03030303 · #11111111`),
  );
  assert.deepEqual(
    r.added.map((note) => note.body),
    ["make test", "“Which?”", "Another session is working in this folder: build the app"],
  );
  assert.equal(
    busy(undefined, r.reading.snapshot().reading),
    "Another session is working in this folder.",
  );
});

test("a setup, a terminal and a request this device cannot read have no body", async () => {
  const r = await open();
  const selection = { model: "default", effort: "default", bypass: false };
  await r.waiting({ type: "setup", models: [], efforts: [], bypassOffered: false, selection }, 600);
  await r.waiting({ type: "terminal", state: "busy" }, 700);
  await r.waiting({ type: "nothing anyone knows" }, 800);
  assert.deepEqual(
    r.added.map((note) => note.body),
    ["", "", ""],
  );
  assert.deepEqual(
    r.added.map((note) => note.subtitle.split(" · ")[0]),
    ["Waiting for you", "Asks to take over", "Waiting for you"],
  );
});

test("a long command is cut and its line breaks are written as marks", async () => {
  const r = await open();
  await r.waiting(shell(`echo one\r\necho two\u2028${"x".repeat(10_000)} end`), 600);
  const body = r.added[0]?.body ?? "";
  assert.ok(body.startsWith("echo one[U+000D] ↵ echo two[U+2028]x"));
  assert.ok(body.endsWith(" end"));
  assert.ok(body.includes("…"));
  // Cut at 4,000 and then marked: each of the two numbers is eight characters for one.
  assert.ok([...body].length <= 4001 + 2 * 7);
});

test("a session with no title is headed by its bot and channel once", async () => {
  const r = await open();
  const root = r.deck.prompt("", ONE, 600);
  r.deck.start(root, ONE, 601);
  r.deck.request(bash("npm run deploy"), root, ONE, 602);
  await r.feed();
  assert.equal(r.added[0]?.title, "03030303 · #11111111");
  assert.equal(r.added[0]?.subtitle, "Needs approval");
});

test("work done names the session and how long the turn took", async () => {
  const r = rig();
  const root = r.deck.prompt("fix the login", ONE, 0);
  r.deck.start(root, ONE, 1);
  await r.feed();
  await r.load();
  r.deck.answer(root, root, ONE, 30);
  endWork(r, root, 31, 29_000);
  await r.feed();
  const note = r.added[0];
  assert.equal(note?.title, "fix the login");
  assert.equal(note?.subtitle, "03030303 · #11111111");
  assert.equal(note?.body, "Done · 29s");
  assert.equal(note?.group, `${ONE_ID}/${keyOf(root)}`);
  assert.match(
    note?.id ?? "",
    new RegExp(`^done/${ONE_ID}/${keyOf(root)}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`),
  );
});

test("each work done is its own notification, and none is removed", async () => {
  const r = await open();
  const root = r.deck.prompt("fix it", ONE, 0);
  r.deck.start(root, ONE, 1);
  await r.feed();
  r.deck.answer(root, root, ONE, 30);
  endWork(r, root, 31);
  await r.feed();
  const next = r.deck.prompt("again", ONE, 40, root);
  r.deck.start(next, ONE, 41);
  await r.feed();
  r.deck.answer(next, root, ONE, 50);
  endWork(r, root, 51);
  await r.feed();
  assert.equal(new Set(r.ids()).size, 2);
  assert.equal(r.added[1]?.body, "Done", "a work whose start the bot does not know");
  await r.gate("not-ready");
  assert.deepEqual(r.removed, []);
});

// MARK: adoption

test("adoption keeps an open request's notification, removes an answered one and leaves work done", async () => {
  const r = rig();
  const kept = await r.waiting(bash("ls"), 0);
  const answered = await r.waiting(bash("ls"), 10);
  await r.say({ withdrawn: true }, { re: answered.request, root: answered.root }, 20);
  // One of another pairing, whose channel the reading does not hold.
  const foreign = `${hexOf(0x99, 32)}/${keyOf(kept.root)}/${keyOf(kept.request)}`;
  assert.ok(REQUESTS["notify:remove"].arg?.is({ ids: [doneId] }), "a real work done's name");
  r.centre.delivered = [kept.id, answered.id, doneId, foreign, "something/else"];
  await r.load();
  assert.deepEqual(r.removed, [answered.id, foreign]);
  assert.deepEqual([...r.notifier.raised], [keyOf(kept.request)]);
  // A later `gone` covers the adopted one.
  await r.say({ withdrawn: true }, { re: kept.request, root: kept.root }, 30);
  assert.ok(r.removed.includes(kept.id));
  assert.equal(r.notifier.raised.size, 0);
});

test("a reset while the delivered list is on its way leaves it to the next adoption", async () => {
  const r = rig();
  const kept = await r.waiting(bash("ls"), 0);
  r.centre.delivered = [kept.id];
  r.centre.holdsDelivered = true;
  await r.load();
  await r.reset();
  for (const release of r.centre.release.splice(0)) release();
  await tick();
  assert.deepEqual(r.removed, [], "the empty reading says nothing of the request");
  assert.equal(r.notifier.raised.size, 0);
});

// MARK: a raise and a gone

test("a request withdrawn during its show has its removal asked after it", async () => {
  const r = await open();
  r.centre.holds = true;
  const found = await r.waiting();
  await r.say({ withdrawn: true }, { re: found.request, root: found.root });
  assert.deepEqual(r.ids(), [found.id]);
  assert.deepEqual(r.removed, [found.id]);
  assert.equal(r.notifier.raised.size, 0);
});

test("a request answered on another device is removed", async () => {
  const r = await open();
  const found = await r.waiting();
  await r.say({ answered: true }, { re: found.request, root: found.root });
  assert.deepEqual(r.removed, [found.id]);
  assert.equal(r.notifier.raised.size, 0);
  assert.equal(r.notifier.settling.size, 0);
});

// MARK: settling

test("a reply that a new reading no longer holds raises the request again", async () => {
  const r = await open();
  const found = await r.waiting();
  const asked = [...r.deck.views];
  await r.reply(found);
  assert.deepEqual(r.removed, [found.id]);
  assert.ok(r.notifier.settling.has(keyOf(found.request)));
  await r.reset();
  await r.again(asked);
  await r.load();
  assert.deepEqual(r.ids(), [found.id, found.id]);
  assert.equal(r.notifier.settling.has(keyOf(found.request)), false);
  assert.deepEqual([...r.notifier.raised], [keyOf(found.request)]);
});

test("a reply the bot took leaves settling", async () => {
  const r = await open();
  const found = await r.waiting();
  await r.reply(found);
  await r.say({ answered: true }, { re: found.request, root: found.root }, 710);
  assert.equal(r.notifier.settling.size, 0);
  assert.equal(r.added.length, 1);
});

test("a thread still on its way at `loaded` keeps its notification, and is judged once the states are told", async () => {
  const r = rig();
  const found = await r.waiting();
  await r.load();
  await r.reset();
  r.centre.delivered = [found.id];
  await r.loadedAlone();
  assert.deepEqual(r.removed, [], "its thread may still come");
  await r.again(r.deck.views);
  assert.deepEqual(r.added, [], "and it is no news when it does");
});

test("a request the copy lacks keeps its notification until the relay's states are told, whatever the copy's said", async () => {
  const r = rig();
  const found = await r.waiting();
  await r.load();
  await r.reset();
  r.centre.delivered = [found.id];
  await r.copied();
  await r.passed();
  await r.settled();
  assert.deepEqual(r.removed, [], "the relay may have refused its thread");
  await r.again(r.deck.views);
  await r.states();
  assert.deepEqual([r.removed, r.added], [[], []]);
  assert.deepEqual([...r.notifier.raised], [keyOf(found.request)]);
});

// MARK: the end of the checks

/** A session that ended its turn with a pull request whose checks run; `end` writes them as they ended. */
async function watching(r: Rig) {
  const root = r.deck.ended("publish", ONE, 700, 705);
  r.deck.work(root, 710, [repository([pull(42, "a1", "pending")])]);
  await r.feed();
  // The turn's own `Work done` is not what these look at.
  r.added.length = 0;
  const end = async (standing: "pending" | "passed" | "failed", seconds = 800, head = "a1") => {
    r.deck.work(root, seconds, [repository([pull(42, head, standing)])]);
    await r.feed();
  };
  return { root, end };
}

test("the end of the checks is told with the number and the outcome", async () => {
  const r = await open();
  const { root, end } = await watching(r);
  assert.equal(r.added.length, 0);
  await end("passed");
  const [note] = r.added;
  assert.equal(r.added.length, 1);
  assert.equal(note?.body, "Pull request #42 checks passed");
  assert.equal(note?.title, "publish");
  assert.match(note?.subtitle ?? "", / \u00b7 #/);
  assert.equal(note?.group, `${ONE_ID}/${keyOf(root)}`);
  assert.match(note?.id ?? "", /^checks\//);
});

test("checks that ended while the app was closed are not told at a launch from the copy, and the next ones are", async () => {
  const r = rig();
  const { end } = await watching(r);
  await r.copied();
  await r.passed();
  await end("passed");
  await r.settled();
  await r.states();
  assert.deepEqual(r.added, []);
  await end("pending", 810, "b2");
  await end("passed", 820, "b2");
  assert.equal(r.added.length, 1);
});

test("failed checks are told with how many failed", async () => {
  const r = await open();
  const { end } = await watching(r);
  await end("failed");
  assert.deepEqual(
    r.added.map((note) => note.body),
    ["Pull request #42, 2 checks failed"],
  );
});

test("the host's words in a notice show what they hide", async () => {
  const r = await open();
  const root = r.deck.ended("publish", ONE, 700, 705);
  const of = (standing: "pending" | "passed") => ({
    ...repository([pull(42, "a1", standing)]),
    host: { name: "GitHub", change: "pull\u202erequest", sign: "#" },
  });
  r.deck.work(root, 710, [of("pending")]);
  await r.feed();
  r.added.length = 0;
  r.deck.work(root, 720, [of("passed")]);
  await r.feed();
  assert.equal(r.added[0]?.body, "Pull[U+202E]request #42 checks passed");
});

test("Checks done off tells nothing, and nothing is left to tell when it comes back", async () => {
  const r = await open();
  const { end } = await watching(r);
  r.prefs.notifyChecks = false;
  await end("passed");
  r.prefs.notifyChecks = true;
  await end("passed", 810);
  assert.deepEqual(r.added, []);
  await end("passed", 820, "b2");
  assert.deepEqual(r.added, [], "a head never seen pending");
});

test("with Notifications off no end of checks is told, and each other switch leaves it", async () => {
  const off = await open();
  const first = await watching(off);
  off.prefs.notifications = false;
  await first.end("passed");
  assert.deepEqual(off.added, []);
  const on = await open();
  const second = await watching(on);
  on.prefs.notifyDone = false;
  on.prefs.notifyWaiting = false;
  await second.end("passed");
  assert.equal(on.added.length, 1);
});

test("checks that end after a reset are told: the app saw them pending", async () => {
  const r = await open();
  const { root } = await watching(r);
  await r.reset();
  r.deck.work(root, 800, [repository([pull(42, "a1", "passed")])]);
  assert.equal(r.added.length, 0, "nothing while the gate is shut");
  await r.again(r.deck.views);
  await r.load();
  assert.deepEqual(
    r.added.map((note) => note.group),
    [`${ONE_ID}/${keyOf(root)}`],
  );
});

test("checks that end while the threads are still to come after a reset are told", async () => {
  const r = await open();
  const { root } = await watching(r);
  await r.reset();
  await r.loadedAlone();
  r.deck.work(root, 800, [repository([pull(42, "a1", "passed")])]);
  await r.again(r.deck.views);
  await r.states();
  assert.equal(r.added.length, 1);
});

test("checks that ended while their thread was let go are not told when it is opened", async () => {
  const r = await open();
  const { root } = await watching(r);
  await r.drop();
  r.deck.work(root, 800, [repository([pull(42, "a1", "passed")])]);
  await r.again(r.deck.views);
  assert.deepEqual(r.added, []);
});

test("checks that ended while a thread was not in the start set are not told when it is opened", async () => {
  const r = await open();
  const { root } = await watching(r);
  await r.reset();
  await r.load();
  r.deck.work(root, 800, [repository([pull(42, "a1", "passed")])]);
  await r.again(r.deck.views);
  assert.deepEqual(r.added, []);
});

test("a head told before its thread was let go is not told again", async () => {
  const r = await open();
  const { end } = await watching(r);
  await end("passed");
  await r.drop();
  await r.again(r.deck.views);
  await end("pending", 810);
  await end("passed", 820);
  assert.equal(r.added.length, 1);
});

test("checks that end outside the paired screen are not told, then or after", async () => {
  const r = await open();
  const { end } = await watching(r);
  await r.gate("not-ready");
  await end("passed");
  await r.gate("paired");
  await end("passed", 810);
  assert.deepEqual(r.added, []);
});

test("an app started after the checks ended tells none", async () => {
  const r = rig();
  const root = r.deck.ended("publish", ONE, 700, 705);
  r.deck.work(root, 710, [repository([pull(42, "a1", "passed")])]);
  await r.feed();
  await r.load();
  r.deck.work(root, 800, [repository([pull(42, "a1", "passed")])]);
  await r.feed();
  assert.deepEqual(r.added, []);
});
