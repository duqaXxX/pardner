/**
 * The page's store (plan 2.2 to 2.4): what it holds, then what the page adds: the one queue and its answer names,
 * `stop()`, one notification an event, the light mode, the history's state and the seam its pages are wired to.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { DevicesState, Json, Reading } from "../../../app/host-interface.ts";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  type HistoryDoor,
  type HistoryFeed,
  isComing,
  type ReadingStore,
  startReading,
} from "../../../app/pages/shared/reading/store.ts";
import type { DeletionView, MessageView } from "../../../src/protocol/index.ts";
import { stillHeld } from "../../support/heap.ts";
import { fakeLink, taken } from "./fake-link.ts";
import { filled, hexOf } from "./fixtures.ts";
import { answerNameOf } from "./parity/reading-fold.ts";

const CHANNEL = hexOf(1, 32);
const ALICE = 2;
const BOT = 3;
const MAC = 6;

interface Sent {
  kind?: number;
  channel?: number;
  content?: unknown;
  to?: number;
  re?: [number, number];
  thread?: [number, number];
}

const reference = ([device, name]: [number, number]) => ({
  device: filled(device, 32),
  name: filled(name, 16),
});
const hexRef = ([device, name]: [number, number]) => ({
  device: hexOf(device, 32),
  name: hexOf(name, 16),
});

/** A message of `sender` at `position`, named by its position. */
function view(sender: number, position: number, options: Sent = {}): MessageView {
  return {
    do: "message",
    position,
    channel: filled(options.channel ?? 1, 32),
    sender: filled(sender, 32),
    name: filled(position, 16),
    epoch: filled(9, 32),
    time: 1_700_000_000_000 + position * 1000,
    kind: options.kind ?? 1,
    blobs: [],
    again: false,
    files: [],
    ...(options.to !== undefined && { to: filled(options.to, 32) }),
    ...(options.re && { re: reference(options.re) }),
    ...(options.thread && { thread: reference(options.thread) }),
    text: JSON.stringify(options.content ?? { text: "hello" }),
  };
}

const delivered = (...views: unknown[]): Reading => ({ is: "delivered", views: views as Json[] });
const prompt = (position: number) =>
  view(ALICE, position, { kind: 2, to: BOT, content: { text: "go" } });
const erased = (channel: number): DeletionView => ({
  do: "deletion",
  channel: filled(channel, 32),
  scope: "channel",
  covered: [],
});
const profileOf = (name: string): Reading => ({
  is: "profile",
  value: { bot: filled(BOT, 32), profile: { name } },
});

const row = (id: number, kind: "app" | "bot", active = true): DevicesState["rows"][number] => ({
  id: hexOf(id, 32),
  kind,
  shortForm: "aaaa",
  adder: { is: "none" },
  position: 1,
  active,
  isThisMac: false,
  onlyHolderEpochs: 0,
  addedWhileRemoving: false,
  isEarlierKeys: false,
});
const devices = (over: Partial<DevicesState> = {}): DevicesState => ({
  rows: [],
  pendingEntry: false,
  removing: [],
  seenTogether: false,
  notes: {},
  avatars: {},
  cards: {},
  ...over,
});

const STATE = {
  folder: "/srv/code/demo",
  state: "usable",
  defaults: { model: "m", effort: "e", mode: "normal" },
  working: [],
};

function started({ messages = true, pages = true } = {}) {
  const link = fakeLink();
  const store = startReading(link.host, { messages, ...(pages && { pages: link.host }) });
  let told = 0;
  store.subscribe(() => told++);
  return { link, store, told: () => told };
}
const channelOf = (store: ReadingStore, id = CHANNEL) => store.snapshot().reading.channels.get(id);
const positions = (store: ReadingStore) => channelOf(store)?.messages.map((m) => m.position);

/** Holds every digest until the function it returns is called, which resolves once the digests are in and their queue has run. */
function holdDigests(t: TestContext): () => Promise<void> {
  const real = crypto.subtle.digest.bind(crypto.subtle);
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const made: Promise<ArrayBuffer>[] = [];
  t.mock.method(crypto.subtle, "digest", (...args: Parameters<typeof real>) => {
    const digest = gate.then(() => real(...args));
    made.push(digest);
    return digest;
  });
  return async () => {
    open();
    await Promise.all(made);
    await new Promise((resolve) => setImmediate(resolve));
  };
}

// MARK: the store's cases

test("deliveries and profiles reach the model, and a reset empties it", () => {
  const { link, store } = started();
  link.reading(delivered(view(ALICE, 0)));
  link.reading(delivered({ do: "rest" }));
  link.reading(profileOf("mini"));
  link.reading(delivered(view(ALICE, 1)));
  assert.deepEqual(positions(store), [0, 1], "a rest is not a message");
  assert.equal(store.snapshot().reading.profiles.get(hexOf(BOT, 32))?.name, "mini");
  link.reading({ is: "reset" });
  const { reading } = store.snapshot();
  assert.equal(reading.channels.size, 0, "nothing of the last connection stays drawn");
  assert.equal(reading.profiles.size, 0);
});

test("each reset raises the generation and nothing else does", () => {
  const { link, store } = started();
  const generation = () => store.snapshot().reading.generation;
  assert.equal(generation(), 0);
  link.reading(delivered(view(ALICE, 0)));
  link.reading({ is: "loaded" });
  assert.equal(generation(), 0, "a message and the start set's end are no new start");
  link.reading({ is: "reset" });
  assert.equal(generation(), 1);
  link.reading({ is: "reset" });
  assert.equal(generation(), 2, "also one over an empty reading");
});

test("a new connection rebuilds from empty", () => {
  const { link, store } = started();
  link.reading(delivered(view(ALICE, 0)));
  link.reading(delivered(view(ALICE, 1)));
  link.reading({ is: "reset" });
  link.reading(delivered(view(ALICE, 0)));
  assert.deepEqual(positions(store), [0]);
});

test("a batch folds as the same views one by one, and a new incarnation empties nothing", () => {
  const views = [
    { do: "incarnation", changed: true, first: false },
    view(ALICE, 0),
    view(ALICE, 1),
    { do: "rest" },
  ];
  const seeded = () => {
    const made = started();
    made.link.reading(delivered(view(ALICE, 0), view(ALICE, 1), view(ALICE, 2)));
    return made;
  };
  const [batched, single] = [seeded(), seeded()];
  batched.link.reading(delivered(...views));
  for (const one of views) single.link.reading(delivered(one));
  assert.deepStrictEqual(batched.store.snapshot().reading, single.store.snapshot().reading);
  assert.deepEqual(positions(batched.store), [0, 1, 2]);
});

test("the bots' display names come from the device list and outlive a reset", () => {
  const { link, store } = started();
  link.devices(
    devices({
      notes: {
        [hexOf(BOT, 32)]: { name: "Study", description: "In the study" },
        [hexOf(ALICE, 32)]: { description: "No name" },
      },
    }),
  );
  const names = () => [...store.snapshot().reading.botNames];
  assert.deepEqual(names(), [[hexOf(BOT, 32), "Study"]], "a description alone gives no name");
  link.reading({ is: "reset" });
  assert.deepEqual(names(), [[hexOf(BOT, 32), "Study"]], "they do not come with a connection");
  link.devices(devices());
  assert.deepEqual(names(), [], "an erased pairing takes them away");
});

test("a device list that changes the own devices and bots reads the channels once, and the same list nothing", () => {
  const { link, store, told } = started();
  link.reading(delivered(view(ALICE, 0)));
  let before = told();
  const list = devices({ rows: [row(ALICE, "app"), row(BOT, "bot")] });
  link.devices(list);
  assert.equal(told(), before + 1, "both sets changed: one notification");
  assert.deepEqual([...store.snapshot().reading.ownApps], [hexOf(ALICE, 32)]);
  assert.deepEqual([...store.snapshot().reading.ownBots], [hexOf(BOT, 32)]);
  const held = store.snapshot();
  before = told();
  link.devices(list);
  assert.equal(store.snapshot(), held);
  assert.equal(told(), before);
  link.devices(devices({ rows: [row(ALICE, "app"), row(BOT, "bot", false)] }));
  assert.equal(told(), before + 1, "a removal reads the channels again");
  assert.deepEqual(
    [...store.snapshot().reading.ownBots],
    [hexOf(BOT, 32)],
    "a bot the list keeps as removed is still an own bot",
  );
  assert.deepEqual([...store.snapshot().reading.goneBots], [hexOf(BOT, 32)]);
  link.devices(devices({ rows: [row(ALICE, "app", false)] }));
  assert.equal(store.snapshot().reading.ownApps.size, 0, "a removed app is not own");
  assert.equal(store.snapshot().reading.ownBots.size, 0);
  assert.equal(store.snapshot().reading.goneBots.size, 0);
  assert.equal(told(), before + 2);
});

test("a bot is gone only by a row that says it is not active, and stays so over a reset", () => {
  const { link, store } = started();
  const { active: _, ...silent } = row(MAC, "bot");
  link.devices(devices({ rows: [silent, row(BOT, "bot", false)] as DevicesState["rows"] }));
  const gone = () => [...store.snapshot().reading.goneBots];
  assert.deepEqual(gone(), [hexOf(BOT, 32)], "a row with no `active` is not gone");
  link.reading({ is: "reset" });
  assert.deepEqual(gone(), [hexOf(BOT, 32)], "it does not come with a connection");
  link.devices(devices({ rows: [row(BOT, "bot")] }));
  assert.deepEqual(gone(), [], "added again");
});

test("the person's own devices outlive a reset: the reply of a Mac that never prompted counts", async () => {
  const { link, store } = started();
  link.devices(devices({ rows: [row(MAC, "app")] }));
  link.reading({ is: "reset" });
  const root: [number, number] = [ALICE, 0];
  await taken(link, store, delivered(prompt(0)));
  link.reading(delivered(view(BOT, 1, { kind: 3, re: root, content: {} })));
  const content = { title: "Allow?", request: { type: "permission" } };
  link.reading(delivered(view(BOT, 2, { kind: 9, re: root, thread: root, content })));
  const answer = { answer: { type: "permission", allow: true } };
  link.reading(
    delivered(view(MAC, 3, { kind: 10, to: BOT, re: [BOT, 2], thread: root, content: answer })),
  );
  const thread = channelOf(store)?.threads.get(refKey(hexRef(root)));
  assert.deepEqual(thread?.requests.get(refKey(hexRef([BOT, 2]))), { is: "replied" });
});

test("the bots of the device list set the state read and outlive a reset", () => {
  const { link, store } = started();
  link.devices(devices({ rows: [row(BOT, "bot", false)] }));
  link.reading({ is: "reset" });
  link.reading(delivered(view(7, 0, { kind: 8, content: STATE })));
  link.reading(delivered(view(BOT, 1, { kind: 8, content: STATE })));
  assert.deepEqual([...(channelOf(store)?.bound.keys() ?? [])], [hexOf(BOT, 32)]);
  assert.deepEqual(channelOf(store)?.timeline, [], "neither is drawn");
});

// MARK: from the start

test("the store listens before startReading returns, so a list sent at the page's load is not missed", () => {
  const link = fakeLink();
  const store = startReading(link.host, { messages: true });
  assert.equal(link.listening(), 2);
  // As main does at `did-finish-load`: the list first, then what the link reads.
  link.devices(devices({ rows: [row(BOT, "bot")] }));
  link.reading(delivered(view(BOT, 0, { kind: 8, content: STATE })));
  assert.deepEqual([...(channelOf(store)?.bound.keys() ?? [])], [hexOf(BOT, 32)]);
  store.stop();
  assert.equal(link.listening(), 0);
});

test("snapshot and subscribe work detached from the store, as useSyncExternalStore takes them", () => {
  const link = fakeLink();
  const { snapshot, subscribe } = startReading(link.host, { messages: true, pages: link.host });
  let told = 0;
  const stop = subscribe(() => told++);
  link.reading(delivered(view(ALICE, 0)));
  assert.equal(snapshot().reading.channels.size, 1);
  assert.equal(told, 1);
  stop();
  link.reading(delivered(view(ALICE, 1)));
  assert.equal(told, 1, "a listener that stopped hears no more");
});

// MARK: the queue and the answer names

test("a prompt read by the real path fills its thread's answered with the answer's name", async () => {
  const { link, store } = started();
  await taken(link, store, delivered(prompt(0), view(BOT, 1, { kind: 3, re: [ALICE, 0] })));
  const root = hexRef([ALICE, 0]);
  const thread = channelOf(store)?.threads.get(refKey(root));
  assert.deepEqual([...(thread?.answered ?? [])], [[answerNameOf(root), root]]);
  const message = channelOf(store)?.messages.find((m) => m.kind === 2);
  assert.equal(message?.answerName, answerNameOf(root), "carried by the message for a rebuild");
});

test("a prompt that does not read asks for no name and holds nothing back", () => {
  const { link, store } = started();
  const short = { ...prompt(1), sender: filled(ALICE, 31) };
  link.reading(delivered(short, view(ALICE, 0)));
  assert.deepEqual(positions(store), [0], "folded in the same task");
});

test("a batch with no prompt folds in the same task, one with a prompt once its name is made", async (t) => {
  const release = holdDigests(t);
  const { link, store, told } = started();
  link.reading(delivered(view(ALICE, 0)));
  assert.deepEqual(positions(store), [0]);
  link.reading(delivered(prompt(1)));
  assert.deepEqual(positions(store), [0]);
  assert.equal(told(), 1);
  await release();
  assert.deepEqual(positions(store), [0, 1]);
  assert.equal(told(), 2);
});

test("what comes behind a batch that waits for its names keeps the link's order", async (t) => {
  const release = holdDigests(t);
  const { link, store } = started();
  const heard: string[] = [];
  store.onValue((event) => heard.push(event.is));
  link.reading(delivered(prompt(0)));
  link.reading({ is: "reset" });
  link.devices(devices({ rows: [row(BOT, "bot")] }));
  link.reading(delivered(view(ALICE, 5, { channel: 4 })));
  link.reading(delivered(prompt(6)));
  link.reading(profileOf("mini"));
  assert.equal(store.snapshot().reading.channels.size, 0);
  assert.equal(store.snapshot().reading.ownBots.size, 0, "the list waits its turn too");
  assert.deepEqual(heard, []);
  await release();
  assert.deepEqual(heard, ["delivered", "reset", "delivered", "delivered", "profile"]);
  const { reading } = store.snapshot();
  assert.deepEqual([...reading.channels.keys()].sort(), [CHANNEL, hexOf(4, 32)]);
  assert.deepEqual(positions(store), [6], "the batch before the reset went with it");
  assert.equal(reading.ownBots.size, 1);
});

test("stop() while a batch waits for its names: nothing is folded or told afterwards", async (t) => {
  const release = holdDigests(t);
  const { link, store, told } = started();
  let heard = 0;
  store.onValue(() => heard++);
  link.reading(delivered(view(ALICE, 0)));
  link.reading(delivered(prompt(1)));
  link.reading(profileOf("mini"));
  store.stop();
  const after = store.snapshot();
  assert.equal(after.reading.channels.size, 0, "stop() drops the window's copy");
  await release();
  assert.equal(store.snapshot(), after);
  assert.equal(told(), 2, "the batch folded before, and stop() itself");
  assert.equal(heard, 1);
  store.stop();
  link.reading(delivered(view(ALICE, 2)));
  assert.equal(store.snapshot(), after);
});

test("stop() tells each listener once, with the empty snapshot and the history stopped", () => {
  const history = recording();
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host }, history.make);
  link.reading(delivered(view(ALICE, 0)));
  const heard: [number, string | undefined][] = [];
  store.subscribe(() => heard.push([store.snapshot().reading.channels.size, history.calls.at(-1)]));
  let values = 0;
  store.onValue(() => values++);
  store.stop();
  store.stop();
  assert.deepEqual(heard, [[0, "stop"]]);
  assert.equal(values, 0, "stop() is no event of the link");
});

test("stop() leaves nothing of what was read reachable from the store, and drops its listeners", async () => {
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host });
  /** Weak references alone to what the store holds, made in a call of its own so that the test holds none. */
  const read = () => {
    const listener = () => {};
    const value = () => {};
    store.subscribe(listener);
    store.onValue(value);
    link.reading(delivered(view(ALICE, 0)));
    link.reading({
      is: "names",
      value: { names: [{ kind: 14, target: filled(1, 32), name: "general" }] },
    });
    const snapshot = store.snapshot();
    return {
      snapshot: new WeakRef(snapshot),
      names: new WeakRef(snapshot.reading.names),
      channel: new WeakRef(channelOf(store) as object),
      listener: new WeakRef(listener),
      value: new WeakRef(value),
    };
  };
  const refs = read();
  assert.deepEqual(await stillHeld(refs), Object.keys(refs), "all held while it runs");
  store.stop();
  assert.deepEqual(await stillHeld(refs), []);
  assert.equal(channelOf(store), undefined, "the store itself is still there");
});

test("a listener that stops the store ends the event there", () => {
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host });
  const heard: number[] = [];
  let values = 0;
  store.subscribe(() => store.stop());
  store.subscribe(() => heard.push(store.snapshot().reading.channels.size));
  store.onValue(() => values++);
  link.reading(delivered(view(ALICE, 0)));
  assert.deepEqual(heard, [0], "told by stop() alone");
  assert.equal(values, 0);

  let later = 0;

  const other = fakeLink();
  const second = startReading(other.host, { messages: true, pages: other.host });
  second.onValue(() => second.stop());
  second.onValue(() => later++);
  other.reading(delivered(view(ALICE, 0)));
  assert.equal(later, 0, "an onValue listener that stops it silences the ones after");
});

test("an event told while a listener runs is taken after the one being told", () => {
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host });
  const heard: string[] = [];
  store.onValue((event) => heard.push(event.is));
  const stop = store.subscribe(() => {
    stop();
    link.reading({ is: "loaded" });
  });
  link.reading(delivered(view(ALICE, 0)));
  assert.deepEqual(heard, ["delivered", "loaded"]);
});

test("a listener that throws does not stall the queue", () => {
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host });
  const stop = store.subscribe(() => {
    stop();
    throw new Error("a broken listener");
  });
  assert.throws(() => link.reading(delivered(view(ALICE, 0))), /a broken listener/);
  link.reading(delivered(view(ALICE, 1)));
  assert.deepEqual(positions(store), [0, 1]);
});

test("an event queued behind a listener that throws is still taken", async () => {
  const { link, store } = started();
  const stop = store.subscribe(() => {
    stop();
    link.reading(delivered(view(ALICE, 1)));
    throw new Error("a broken listener");
  });
  assert.throws(() => link.reading(delivered(view(ALICE, 0))), /a broken listener/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(positions(store), [0, 1]);
});

test("a listener that throws after a batch waited for its names: the queue is taken and the error surfaces", async (t) => {
  // The throw has no caller there: the test runner's own handler would fail the test, so it is set aside for this one.
  const runners = process.listeners("unhandledRejection");
  const rejected: unknown[] = [];
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", (error) => rejected.push(error));
  t.after(() => {
    process.removeAllListeners("unhandledRejection");
    for (const listener of runners) process.on("unhandledRejection", listener);
  });
  const release = holdDigests(t);
  const { link, store } = started();
  const stop = store.subscribe(() => {
    stop();
    throw new Error("a broken listener");
  });
  link.reading(delivered(prompt(0)));
  link.reading(delivered(view(ALICE, 1)));
  link.reading({ is: "loaded" });
  await release();
  assert.deepEqual(positions(store), [0, 1]);
  assert.equal(store.snapshot().history.loaded, true);
  assert.deepEqual(rejected, [new Error("a broken listener")]);
});

test("every subscriber is told when one before it throws, of a change and of stop(), and the first error is thrown", () => {
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host });
  const heard: number[] = [];
  store.subscribe(() => {
    throw new Error("the first broken listener");
  });
  store.subscribe(() => {
    throw new Error("the second broken listener");
  });
  store.subscribe(() => heard.push(store.snapshot().reading.channels.size));
  assert.throws(() => link.reading(delivered(view(ALICE, 0))), /the first broken listener/);
  assert.deepEqual(heard, [1]);
  assert.throws(() => store.stop(), /the first broken listener/);
  assert.deepEqual(heard, [1, 0], "told of the empty snapshot, so it drops what it kept");
});

// MARK: what is told

test("each event that changes something notifies once, and one that changes nothing notifies nobody", () => {
  const { link, store, told } = started();
  link.reading(delivered(view(ALICE, 0), view(ALICE, 1)));
  assert.equal(told(), 1);
  const held = store.snapshot();
  link.reading(delivered({ do: "rest" }));
  link.reading(delivered({ do: "incarnation", changed: false }));
  link.reading({ is: "found", value: { do: "found", run: 1, done: true } });
  link.reading({ is: "page", value: {} });
  assert.equal(store.snapshot(), held);
  assert.equal(told(), 1);
  link.reading({ is: "dropped", value: { channel: filled(1, 32), gone: [reference([ALICE, 0])] } });
  assert.deepEqual(positions(store), [1]);
  assert.equal(told(), 2);
});

test("every part of the model is replaced by its event", () => {
  const { link, store } = started();
  const bot = filled(BOT, 32);
  link.reading({ is: "usage", value: { bot, usage: { at: 1_700_000_000_000, cost: 1.5 } } });
  link.reading({
    is: "names",
    value: { names: [{ kind: 14, target: filled(1, 32), name: "general" }] },
  });
  link.reading({
    is: "arrangement",
    value: { sections: [], panels: null, current: true, behind: false, notApplied: false },
  });
  link.reading({
    is: "profile-write",
    value: { current: true, behind: false, base: true, notApplied: false },
  });
  const { reading } = store.snapshot();
  assert.equal(reading.usages.size, 1);
  assert.equal(reading.names.channels.get(CHANNEL), "general");
  assert.equal(reading.arrangement.current, true);
  assert.equal(reading.profileShown.base, true);
});

test("onValue gets every event in order, each after it is folded", () => {
  const { link, store } = started();
  const heard: [string, number][] = [];
  const stop = store.onValue((event) =>
    heard.push([event.is, store.snapshot().reading.channels.size]),
  );
  link.reading(delivered(view(ALICE, 0)));
  link.reading({ is: "found", value: { do: "found", run: 1, done: true } });
  link.reading({ is: "reset" });
  assert.deepEqual(heard, [
    ["delivered", 1],
    ["found", 1],
    ["reset", 0],
  ]);
  stop();
  link.reading({ is: "loaded" });
  assert.equal(heard.length, 3);
});

test("two stores fed the same events hold the same", async () => {
  const link = fakeLink();
  const stores = [1, 2].map(() => startReading(link.host, { messages: true, pages: link.host }));
  const [a, b] = stores as [ReadingStore, ReadingStore];
  const last = profileOf("mini");
  const done = new Promise<void>((resolve) => b.onValue((e) => e === last && resolve()));
  link.devices(devices({ rows: [row(ALICE, "app"), row(BOT, "bot")] }));
  link.reading(delivered(prompt(0), view(BOT, 1, { kind: 3, re: [ALICE, 0], content: {} })));
  link.reading(
    delivered(view(BOT, 2, { kind: 8, content: STATE }), view(ALICE, 3, { channel: 4 })),
  );
  link.reading(delivered(erased(4)));
  await taken(link, a, last);
  await done;
  assert.deepStrictEqual(a.snapshot(), b.snapshot());
  assert.equal(a.snapshot().reading.channels.size, 1);
});

// The replay is written as plan 2.7 (a) to (d) says the link's log should be (decision 3, not yet answered): what R reads is the same either way.
test("a late window that hears the replay holds what a window that heard everything holds", async () => {
  const list = devices({ rows: [row(ALICE, "app"), row(BOT, "bot")] });
  const name = (target: number, kind: number, text: string) => ({
    kind,
    target: filled(target, 32),
    name: text,
  });
  const root: [number, number] = [ALICE, 0];
  const start = view(BOT, 1, { kind: 3, re: root, content: {} });
  const state = view(BOT, 2, { kind: 8, content: STATE });
  const old = view(ALICE, 3);
  const live = fakeLink();
  const heard = startReading(live.host, { messages: true, pages: live.host });
  live.devices(list);
  live.reading({ is: "reset" });
  live.reading(delivered(prompt(0), start, state, old, view(ALICE, 4, { channel: 4 })));
  live.reading({ is: "names", value: { names: [name(1, 14, "general")] } });
  live.reading({ is: "names", value: { names: [name(4, 14, "gone")] } });
  live.reading({ is: "loaded" });
  live.reading(delivered(erased(4)));
  live.reading({
    is: "dropped",
    value: { channel: filled(1, 32), gone: [reference([ALICE, 3]), reference([BOT, 2])] },
  });
  const changed = delivered({ do: "incarnation", changed: true, first: false });
  await taken(live, heard, changed);

  const replay = fakeLink();
  const late = startReading(replay.host, { messages: true, pages: replay.host });
  replay.devices(list);
  replay.reading({ is: "reset" });
  // (a) the deletion of the channel, (c) the kind 8 through the dropped list.
  replay.reading(delivered(prompt(0), start, state, erased(4)));
  // (b) the names merged per kind and target; (d) no `loaded` after the changed incarnation.
  replay.reading({
    is: "names",
    value: { names: [name(1, 14, "general"), name(4, 14, "gone")] },
  });
  await taken(replay, late, changed);

  assert.deepStrictEqual(late.snapshot().reading, heard.snapshot().reading);
  assert.deepStrictEqual(late.snapshot().history, heard.snapshot().history);
  assert.equal(heard.snapshot().history.loaded, false);
  assert.equal(heard.snapshot().reading.channels.get(CHANNEL)?.bound.size, 1);
});

// MARK: the light mode

test("a window that draws no message holds none, and still what the names, the bots and a deleted channel say", () => {
  const { link, store, told } = started({ messages: false, pages: false });
  link.devices(devices({ notes: { [hexOf(BOT, 32)]: { name: "Study" } } }));
  link.reading(delivered(view(ALICE, 0), prompt(1)));
  assert.equal(store.snapshot().reading.channels.size, 0);
  assert.equal(told(), 1, "the list alone");
  // A prompt in the batch holds nothing back: no name is made for a message that is not folded.
  link.reading(
    delivered(prompt(2), erased(4), {
      do: "deletion",
      channel: filled(1, 32),
      scope: "messages",
      covered: [],
    }),
  );
  assert.deepEqual([...store.snapshot().reading.erased], [hexOf(4, 32)]);
  link.reading({
    is: "names",
    value: { names: [{ kind: 14, target: filled(1, 32), name: "general" }] },
  });
  link.reading(profileOf("mini"));
  const { reading } = store.snapshot();
  assert.equal(reading.names.channels.get(CHANNEL), "general");
  assert.equal(reading.profiles.size, 1);
  assert.equal(reading.botNames.get(hexOf(BOT, 32)), "Study");
  assert.equal(reading.channels.size, 0);
});

// MARK: the avatars

test("the model holds the very bytes of an avatar the list brought, and the store never writes them", () => {
  const { link, store } = started();
  const bytes = filled(7, 16);
  link.devices(devices({ avatars: { [hexOf(BOT, 32)]: bytes } }));
  const held = () => store.snapshot().reading.botAvatars.get(hexOf(BOT, 32));
  assert.equal(held(), bytes);
  link.devices(devices({ avatars: { [hexOf(BOT, 32)]: filled(7, 16) } }));
  assert.equal(held(), bytes, "equal bytes keep their object");
  link.reading({ is: "reset" });
  assert.equal(held(), bytes);
  link.devices(devices({ avatars: { [hexOf(BOT, 32)]: filled(8, 16) } }));
  link.devices(devices());
  store.stop();
  assert.deepEqual(bytes, filled(7, 16));
});

test("the pending card edits of the list reach the model, unchanged ones keeping their object, and are kept across a reset", () => {
  const { link, store } = started();
  const card = { name: "Rosie", description: null, picture: filled(7, 16) };
  const told = () => link.devices(devices({ cards: { [hexOf(BOT, 32)]: structuredClone(card) } }));
  told();
  const held = () => store.snapshot().reading.botCards.get(hexOf(BOT, 32));
  const first = held();
  assert.deepEqual(first, card);
  told();
  assert.equal(held(), first);
  link.reading({ is: "reset" });
  assert.equal(held(), first);
  link.devices(devices());
  assert.equal(held(), undefined);
  store.stop();
});

test("the pairing labels of the list's bots reach the model, a removed one's too, and are kept across a reset", () => {
  const { link, store } = started();
  const rows = [
    { ...row(ALICE, "app"), label: "MacBook" },
    { ...row(BOT, "bot"), label: "studio" },
    { ...row(7, "bot", false), label: "old" },
    row(8, "bot"),
  ];
  link.devices(devices({ rows }));
  const held = () => store.snapshot().reading.botLabels;
  const first = held();
  assert.deepEqual(
    [...first],
    [
      [hexOf(BOT, 32), "studio"],
      [hexOf(7, 32), "old"],
    ],
    "a label names a bot: an app's is left out, and a row with none",
  );
  link.devices(devices({ rows: structuredClone(rows) }));
  assert.equal(held(), first, "equal labels keep the map");
  link.reading({ is: "reset" });
  assert.equal(held(), first);
  link.devices(devices());
  assert.equal(held().size, 0);
  store.stop();
});

// MARK: the door

test("a value of an unexpected shape is skipped, never thrown at", () => {
  const { link, store } = started();
  link.devices(devices({ rows: [row(ALICE, "app")] }));
  const held = store.snapshot();
  const bad = [null, undefined, 7, "x", [], {}, { is: "other" }, { is: "delivered" }];
  for (const value of bad) link.reading(value as unknown as Reading);
  link.reading({ is: "delivered", views: "x" as unknown as Json[] });
  link.reading(delivered(null, 7, { do: 3 }));
  for (const value of [null, 7, {}, { rows: "x" }]) link.devices(value as unknown as DevicesState);
  assert.equal(store.snapshot(), held);
  link.devices({
    rows: [
      null,
      { id: "zz", kind: "bot" },
      { id: hexOf(BOT, 32).toUpperCase(), kind: "bot", label: 7 },
    ],
    notes: { short: { name: "x" }, [hexOf(BOT, 32)]: null },
    avatars: { [hexOf(BOT, 32)]: "x" },
    cards: { [hexOf(BOT, 32)]: "x", short: { name: "x" } },
  } as unknown as DevicesState);
  const { reading } = store.snapshot();
  assert.deepEqual([...reading.ownBots], [hexOf(BOT, 32)], "the good entry stays, in lowercase");
  assert.equal(reading.botNames.size, 0);
  assert.equal(reading.botAvatars.size, 0);
  assert.equal(reading.botCards.size, 0);
  assert.equal(reading.botLabels.size, 0);
});

// MARK: the history's state

test("loaded, unreached and a reset say where the start stands", () => {
  const { link, store } = started();
  const history = () => store.snapshot().history;
  assert.deepEqual(
    [history().loaded, history().stopped, history().startEnded],
    [false, false, false],
  );
  link.reading({ is: "loaded" });
  assert.deepEqual([history().loaded, history().startEnded], [true, true], "no channel to show");
  link.reading(delivered(view(ALICE, 0)));
  assert.equal(history().startEnded, false, "a channel with no page shown yet");
  link.reading({ is: "unreached" });
  assert.deepEqual([history().stopped, history().startEnded], [true, true]);
  assert.equal(isComing(history()), false, "no read ends: what is held is all there is to say");
  link.reading({ is: "reached" });
  assert.equal(history().stopped, false, "a later dial got there");
  assert.equal(isComing(history()), true, "what is on its way is counted no more as whole");
  link.reading({ is: "reset" });
  assert.deepEqual(
    [history().loaded, history().stopped, history().startEnded],
    [false, false, false],
  );
});

test("the start ends where the only channel held is the hidden Panels one", () => {
  const { link, store } = started();
  link.reading(delivered(view(ALICE, 0)));
  link.reading({
    is: "arrangement",
    value: { sections: [], panels: CHANNEL, current: true, behind: false, notApplied: false },
  });
  link.reading({ is: "loaded" });
  assert.equal(store.snapshot().history.startEnded, true);
});

test("`states` says the link holds them, until a reset or a changed incarnation", () => {
  const { link, store } = started();
  const stated = () => store.snapshot().history.stated;
  link.reading({ is: "loaded" });
  assert.equal(stated(), false);
  link.reading({ is: "states" });
  assert.equal(stated(), true);
  link.reading(delivered({ do: "incarnation", changed: false }));
  assert.equal(stated(), true);
  link.reading(delivered({ do: "incarnation", changed: true }));
  assert.equal(stated(), false);
  link.reading({ is: "states" });
  link.reading({ is: "reset" });
  assert.equal(stated(), false);
});

test("a view that ends the connection stops the reads, and a changed incarnation asks the start set again", () => {
  for (const word of ["refused", "put-back", "fault"]) {
    const { link, store, told } = started();
    link.reading(delivered({ do: word }));
    assert.equal(store.snapshot().history.stopped, true, word);
    assert.equal(store.snapshot().history.startEnded, true, word);
    assert.equal(told(), 1, word);
  }
  const { link, store } = started();
  link.reading({ is: "loaded" });
  link.reading(delivered({ do: "incarnation", changed: false }));
  assert.equal(store.snapshot().history.loaded, true);
  link.reading(delivered({ do: "incarnation", changed: true }));
  assert.equal(store.snapshot().history.loaded, false);
});

// MARK: the seam of the history's pages

/** A stand-in history that writes down what it is told, and what the model held then. */
function recording() {
  const calls: string[] = [];
  let door: HistoryDoor | undefined;
  let shown: string | undefined;
  const held = () => door?.snapshot().reading.channels.get(CHANNEL)?.messages.length ?? 0;
  const make = (given: HistoryDoor): HistoryFeed => {
    door = given;
    return {
      get shown() {
        return shown;
      },
      views: (views) => calls.push(`views ${views.length} over ${held()}`),
      loaded: () => calls.push(`loaded ${door?.snapshot().history.loaded}`),
      page: (effect) => calls.push(`page ${JSON.stringify(effect)} over ${held()}`),
      reset: () => calls.push(`reset over ${held()}`),
      stop: () => calls.push("stop"),
    };
  };
  return {
    calls,
    make,
    door: () => door as HistoryDoor,
    show: (channel: string) => {
      shown = channel;
    },
  };
}

test("the history is told the views, loaded, page, reset and stop, in the queue's order", async (t) => {
  const release = holdDigests(t);
  const history = recording();
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host }, history.make);
  link.reading(delivered(prompt(0)));
  link.reading({ is: "loaded" });
  link.reading({ is: "page", value: { done: true } });
  link.reading({ is: "unreached" });
  link.reading({ is: "reset" });
  assert.deepEqual(history.calls, [], "behind the batch that waits");
  await release();
  assert.deepEqual(history.calls, [
    "views 1 over 0",
    "loaded true",
    'page {"done":true} over 1',
    "reset over 0",
  ]);
  store.stop();
  store.stop();
  assert.deepEqual(history.calls.slice(4), ["stop"]);
});

test("what the history writes reaches the snapshot: with its event as one notification, alone as its own", () => {
  const history = recording();
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host }, (door) => ({
    ...history.make(door),
    // Written while a batch is taken, before the store folds it: one notification holds both.
    views: () => door.write({ boardAsking: !door.snapshot().history.boardAsking }),
    page: () => door.write({ asking: new Set(), done: new Set([CHANNEL]) }),
    get shown() {
      return CHANNEL;
    },
  }));
  let told = 0;
  store.subscribe(() => told++);
  link.reading(delivered(view(ALICE, 0)));
  assert.equal(told, 1, "the write and the fold of one batch");
  assert.equal(store.snapshot().history.boardAsking, true);
  link.reading({ is: "loaded" });
  link.reading({ is: "coming", value: { do: "coming", all: false, channels: [] } });
  assert.equal(store.snapshot().history.startEnded, false);
  told = 0;
  link.reading({ is: "page", value: {} });
  assert.deepEqual([...store.snapshot().history.done], [CHANNEL]);
  assert.equal(told, 1);
  history.door().write({ answered: new Set([CHANNEL]) });
  assert.equal(store.snapshot().history.startEnded, true, "the shown channel is answered");
  assert.equal(told, 2);
  const held = store.snapshot();
  history.door().write({ answered: held.history.answered });
  assert.equal(store.snapshot(), held, "nothing new, nothing told");
  assert.equal(told, 2);
  store.stop();
  const stopped = store.snapshot();
  history.door().write({ done: new Set([CHANNEL]) });
  assert.equal(store.snapshot(), stopped, "a page answered after stop() writes nothing");
});

test("the start waits for the threads on their way, not for a channel that still lacks one", () => {
  const history = recording();
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host }, (door) => ({
    ...history.make(door),
    get shown() {
      return CHANNEL;
    },
  }));
  link.reading(delivered(view(ALICE, 0)));
  link.reading({ is: "loaded" });
  history.door().write({ answered: new Set([CHANNEL]) });
  assert.equal(store.snapshot().history.startEnded, false, "threads are on their way");
  // A thread the relay refuses leaves its channel waiting, and must not hold the cover.
  const lacking = { do: "coming", all: false, channels: [Buffer.from(CHANNEL, "hex")] };
  link.reading({ is: "coming", value: lacking as never });
  assert.equal(store.snapshot().history.startEnded, true);
  store.stop();
});

test("a reset empties the whole of the history's state, whatever its pages left in it", () => {
  const history = recording();
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host }, history.make);
  link.reading({ is: "loaded" });
  link.reading({ is: "unreached" });
  history.door().write({
    asking: new Set([CHANNEL]),
    done: new Set([CHANNEL]),
    answered: new Set([CHANNEL]),
    opened: new Set([CHANNEL]),
    floors: new Map([[CHANNEL, 4]]),
    boardAsking: true,
    boardOpened: true,
  });
  link.reading({ is: "reset" });
  assert.deepStrictEqual(store.snapshot().history, {
    loaded: false,
    stated: false,
    coming: { all: true, channels: new Set() },
    heads: new Map(),
    passed: new Map(),
    stopped: false,
    startEnded: false,
    asking: new Set(),
    done: new Set(),
    answered: new Set(),
    opened: new Set(),
    floors: new Map(),
    boardAsking: false,
    boardOpened: false,
  });
});

test("a window that asks no page has no history to tell", () => {
  const history = recording();
  const link = fakeLink();
  startReading(link.host, { messages: true }, history.make);
  link.reading({ is: "loaded" });
  assert.deepEqual(history.calls, []);
});
