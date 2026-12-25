/**
 * What the parity oracle cannot see of the reading model (R2 trial plan, 1; reading plan 4): that a fold writes nothing it was given and keeps the
 * objects of what did not change, across a batch and across a rebuild; that the devices changing reads the channels again to what a fold from
 * scratch makes, hidden fields included; and the functions the screens memoise. What the model says after a fold is the oracle's
 * (`parity/parity.test.ts`).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { holdsOnlyPanelMessages } from "../../../app/pages/panels/exchange/panels-channel.ts";
import { type Channel, readChannel } from "../../../app/pages/shared/reading/channel.ts";
import {
  answersOf,
  apiBots,
  channelNames,
  entries,
  messageAt,
  openLines,
  ownerRequest,
  queued,
  sessions,
  threadOf,
  waiting,
  windows,
} from "../../../app/pages/shared/reading/derived.ts";
import { type Ref, refKey } from "../../../app/pages/shared/reading/ids.ts";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import {
  emptyReading,
  personIcon,
  personName,
  type ReadingState,
  setBotAvatars,
  setBotNames,
  setOwn,
  takeNames,
  takeProfile,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { reuse } from "../../../app/pages/shared/reading/share.ts";
import { newThread, type WorkLine } from "../../../app/pages/shared/reading/thread.ts";
import { CHANNEL, filled, hexOf } from "./fixtures.ts";
import { ReadingFold, take } from "./parity/reading-fold.ts";
import { ask, inThread, key, MAC, PERMISSION, prompt, start } from "./parity/scenarios.ts";
import type { Step } from "./parity/world.ts";
import { ALICE, BOT, World } from "./parity/world.ts";
import { CASES } from "./parity/write-cases.ts";

const CHANNEL_HEX = hexOf(CHANNEL, 32);

const world = () => new World(new ReadingFold());
const channelOf = (state: ReadingState, id = CHANNEL_HEX): Channel => {
  const channel = state.channels.get(id);
  assert.ok(channel, "the channel is held");
  return channel;
};

/** Every channel of `state` read again from its own messages with the sets it holds: what a fold from scratch makes. */
function assertReadFromScratch(state: ReadingState, why: string): void {
  const ctx = { own: state.ownApps, ownBots: state.ownBots, goneBots: state.goneBots };
  for (const [id, channel] of state.channels)
    assert.deepStrictEqual(channel, readChannel(id, channel.messages, ctx), `${why}: ${id}`);
}

/** A reply of the person's to the bot's request, as the app writes it (it carries no `thread`). */
const reply = (w: World, request: Ref, from = ALICE) =>
  w.deliver({ kind: 10, from, json: { answer: PERMISSION }, to: BOT, re: request });

/** A session with its bot started and a request open in it. */
function asking(w: World) {
  const root = prompt(w, "go");
  start(w, root);
  return { root, request: ask(w, root, "permission") };
}

// MARK: sharing

test("a message to another channel, or one that changes nothing, leaves the model as it was", () => {
  const w = world();
  const root = prompt(w, "one");
  start(w, root);
  const before = w.model;
  const held = channelOf(before);
  w.raw({
    ...w.view({ kind: 2, from: ALICE, json: { text: "elsewhere" }, to: BOT }, 90),
    channel: filled(7, 32),
  });
  assert.notEqual(w.model, before);
  assert.equal(channelOf(w.model), held, "this channel keeps its object when another is read");
  assert.equal(w.model.channels.size, 2);

  const settled = w.model;
  const steps = w.steps as [Step, ...Step[]];
  // The first two messages delivered again (a rebuild that reads the same), a view that does not read, and the same own sets.
  assert.equal(take(settled, steps[0]), settled, "a prompt delivered again changes nothing");
  assert.equal(
    takeViews(settled, [null, 7, "text", { do: "message" }, { do: "deletion" }]),
    settled,
  );
  assert.equal(setOwn(settled, new Set(), new Set()), settled, "the same sets are the same model");
  const names = {
    do: "names",
    names: [{ kind: 14, target: filled(1, 32), name: "docs" }],
  };
  const named = takeNames(settled, names);
  assert.notEqual(named, settled);
  assert.equal(takeNames(named, names), named, "the same names are the same model");
});

test("a fold keeps the object of every channel, thread and item it did not change", () => {
  const w = world();
  const one = prompt(w, "one");
  start(w, one);
  const two = prompt(w, "two");
  start(w, two);
  const before = channelOf(w.model);
  const [threadOne, threadTwo] = [before.threads.get(key(one)), before.threads.get(key(two))];
  assert.ok(threadOne && threadTwo);

  w.deliver({
    kind: 1,
    from: BOT,
    json: inThread(one, { say: "notice", markdown: "n" }),
    re: one,
  });
  const after = channelOf(w.model);
  assert.notEqual(after, before);
  assert.equal(after.threads.get(key(two)), threadTwo, "the thread no message reached");
  assert.notEqual(after.threads.get(key(one)), threadOne);
  assert.equal(after.timeline, before.timeline, "no message of the channel's list: the list stays");
  assert.equal(after.replies, before.replies);
  assert.equal(after.bound, before.bound);
  assert.equal(before.messages.length + 1, after.messages.length);
  // A message that reaches a thread and changes nothing in it (the start of a bot that is not its own): the threads are the same map.
  w.deliver({ kind: 3, from: 8, json: {}, re: two });
  const last = channelOf(w.model);
  assert.equal(last.threads, after.threads, "the thread was touched, not written");
  assert.equal(last.threads.get(key(two)), after.threads.get(key(two)));
  assert.equal(threadOne.items.length, 0, "the thread the batch started from is not written");
});

test("a rebuild keeps the object of every thread and item the new message did not change", () => {
  const w = world();
  const one = prompt(w, "one");
  start(w, one);
  w.deliver({ kind: 1, from: BOT, json: inThread(one, { say: "notice", markdown: "n" }), re: one });
  const two = prompt(w, "two");
  start(w, two);
  const before = channelOf(w.model);
  const [threadOne, threadTwo] = [before.threads.get(key(one)), before.threads.get(key(two))];
  assert.ok(threadOne && threadTwo);

  // A page of older history: a message at a place already passed reads the channel again, in position order.
  const older = w.deliver({ kind: 1, from: 9, json: { markdown: "older" }, at: 5 });
  const after = channelOf(w.model);
  assert.notEqual(after, before);
  assert.deepEqual(
    after.messages.map((m) => m.position),
    [5, ...before.messages.map((m) => m.position)],
  );
  assert.equal(after.threads.get(key(one)), threadOne, "the rebuilt thread is the old object");
  assert.equal(after.threads.get(key(two)), threadTwo);
  assert.equal(threadOne.items[0], after.threads.get(key(one))?.items[0]);
  assert.ok(after.threads.has(key(older)), "and the older message made its own");
  assertReadFromScratch(w.model, "after the rebuild");
});

test("a rebuild that changes one thread gives that thread a new object and leaves the others", () => {
  const w = world();
  const root = prompt(w, "go");
  const other = prompt(w, "other");
  start(w, root, undefined);
  w.deliver({ kind: 1, from: ALICE, json: { markdown: "later" }, at: 30 });
  const before = channelOf(w.model);
  // The bot's start of the second prompt, delivered at a place already passed: the channel is read again, and only the second thread changed.
  w.deliver({ kind: 3, from: BOT, json: {}, re: other, at: 20 });
  const after = channelOf(w.model);
  assert.equal(after.threads.get(key(root)), before.threads.get(key(root)));
  assert.notEqual(after.threads.get(key(other)), before.threads.get(key(other)));
  assert.equal(after.threads.get(key(other))?.bot, hexOf(BOT, 32));
  assertReadFromScratch(w.model, "after the rebuild");
});

test("reuse puts the old object back for every part that holds the same, and the fresh one for the rest", () => {
  const bytes = new Uint8Array([1, 2]);
  const old = {
    map: new Map([["a", { n: 1 }]]),
    set: new Set(["x"]),
    list: [{ item: "message", key: "k1" }],
    bytes,
    plain: { deep: { v: 1 } },
  };
  const same = reuse(old, {
    map: new Map([["a", { n: 1 }]]),
    set: new Set(["x"]),
    list: [{ item: "message", key: "k1" }],
    bytes: new Uint8Array([1, 2]),
    plain: { deep: { v: 1 } },
  });
  assert.equal(same, old, "equal in every field: the old object");
  const changed = reuse(old, {
    map: new Map([["a", { n: 1 }]]),
    set: new Set(["x", "y"]),
    list: [{ item: "message", key: "k1" }],
    bytes: new Uint8Array([1, 3]),
    plain: { deep: { v: 1 } },
  });
  assert.notEqual(changed, old);
  assert.equal(changed.map, old.map, "an unchanged map is the old one");
  assert.equal(changed.list, old.list);
  assert.equal(changed.plain, old.plain);
  assert.notEqual(changed.set, old.set);
  assert.notEqual(changed.bytes, old.bytes, "bytes are equal by their bytes");
  // A list of items is read by the identity of its items, so an item that moved is not taken for another.
  const first = { item: "message", key: "a", n: 1 };
  const second = { item: "message", key: "b", n: 1 };
  const moved = reuse([first, second], [{ ...second }, { ...first }]);
  assert.deepEqual(moved, [second, first]);
  assert.equal(moved[0], second);
  assert.equal(moved[1], first);
  // A field that is absent and one that holds `undefined` are the same.
  const absent = { a: 1 };
  assert.equal(reuse(absent, { a: 1, b: undefined }), absent);
  // The Map's size is part of what is compared.
  const two = new Map([["a", 1]]);
  assert.notEqual(
    reuse(
      two,
      new Map([
        ["a", 1],
        ["b", 2],
      ]),
    ),
    two,
  );
});

/** `value` and everything it holds made unwritable: a write throws (a Map or a Set by its methods, an object or an array by being frozen). */
const sealed = new WeakSet<object>();
function seal(value: unknown, seen = sealed): void {
  if (typeof value !== "object" || value === null || seen.has(value)) return;
  seen.add(value);
  if (value instanceof Uint8Array) return;
  const refuse = () => {
    throw new Error("a fold wrote a state it was given");
  };
  if (value instanceof Map) {
    for (const [k, v] of value) {
      seal(k, seen);
      seal(v, seen);
    }
    for (const method of ["set", "delete", "clear"])
      Object.defineProperty(value, method, { value: refuse });
    return;
  }
  if (value instanceof Set) {
    for (const v of value) seal(v, seen);
    for (const method of ["add", "delete", "clear"])
      Object.defineProperty(value, method, { value: refuse });
    return;
  }
  for (const v of Object.values(value)) seal(v, seen);
  Object.freeze(value);
}

test("a fold writes nothing it was given: every case folded over states made unwritable", () => {
  let steps = 0;
  for (const file of readdirSync(CASES).filter((name) => name.endsWith(".json"))) {
    const made = JSON.parse(readFileSync(join(CASES, file), "utf8")) as {
      name: string;
      steps: Step[];
    };
    let state = emptyReading();
    made.steps.forEach((step, i) => {
      seal(state);
      try {
        state = take(state, step);
      } catch (error) {
        assert.fail(`${made.name}, step ${i}: ${(error as Error).message}`);
      }
      steps++;
    });
  }
  assert.ok(steps > 500, "the cases were read");
});

// MARK: the devices change (plan 4)

const state = (o: Record<string, unknown> = {}) => ({
  folder: "/srv/code/demo",
  state: "usable",
  defaults: { model: "a", effort: "a", mode: "normal" },
  working: [],
  ...o,
});

test("a kind 8 from a bot that becomes one of the person's own is read once the log names it, and not after it leaves", () => {
  const w = world();
  w.deliver({ kind: 8, from: BOT, json: state() });
  const before = w.model;
  assert.equal(channelOf(before).bound.size, 0, "not an own bot yet");
  w.setOwnBots([BOT]);
  const bound = channelOf(w.model).bound.get(hexOf(BOT, 32));
  assert.equal(bound?.bind.folder, "/srv/code/demo");
  assert.equal(channelOf(w.model).defaults.size, 1);
  assertReadFromScratch(w.model, "the bot became own");
  w.setOwnBots([]);
  assert.deepStrictEqual(channelOf(w.model), channelOf(before), "and as before when it leaves");
  assertReadFromScratch(w.model, "the bot left");
});

test("a reply from a device that becomes the person's own changes the request's status", () => {
  const w = world();
  const { root, request } = asking(w);
  reply(w, request, MAC);
  const status = () => channelOf(w.model).threads.get(key(root))?.requests.get(key(request))?.is;
  assert.equal(status(), "open", "a device that is neither own nor the prompt's owner");
  const first = channelOf(w.model);
  w.setOwnDevices([MAC]);
  assert.equal(status(), "replied");
  assertReadFromScratch(w.model, "the device became own");
  w.setOwnDevices([]);
  assert.equal(status(), "open");
  assert.deepStrictEqual(channelOf(w.model), first);
});

test("a channel equal in what it shows is the fresh fold's when a hidden field moved with the devices", () => {
  const w = world();
  const { root, request } = asking(w);
  reply(w, request, ALICE); // the prompt's owner: counts as ever
  reply(w, request, MAC); // counts only once the device is own
  const before = channelOf(w.model);
  assert.equal(before.replies.size, 1);
  w.setOwnDevices([MAC]);
  const after = channelOf(w.model);
  assert.notEqual(after, before, "a hidden field moved: the channel is not the old object");
  assert.equal(after.replies.size, 2);
  assert.equal(
    after.threads.get(key(root)),
    before.threads.get(key(root)),
    "what it shows is the same: the thread is the old object",
  );
  assertReadFromScratch(w.model, "a hidden field moved");
});

test("own devices that no message of a channel names leave its object", () => {
  const w = world();
  const { root } = asking(w);
  const before = w.model;
  w.setOwnDevices([hexOf(9, 1) ? 9 : 9]);
  assert.notEqual(w.model, before, "the set is the model's");
  assert.equal(w.model.channels, before.channels, "no channel changed: the map is the old one");
  assert.ok(channelOf(w.model).threads.has(key(root)));
});

test("own devices and bots swapped for others of the same count are the new ones", () => {
  const [one, other] = [hexOf(7, 32), hexOf(8, 32)];
  const first = setOwn(emptyReading(), new Set([one]), new Set([one]));
  const devices = setOwn(first, new Set([other]), new Set([one]));
  assert.deepEqual([...devices.ownApps], [other]);
  const bots = setOwn(first, new Set([one]), new Set([other]));
  assert.deepEqual([...bots.ownBots], [other]);
  assert.equal(
    setOwn(devices, new Set([other]), new Set([one])),
    devices,
    "the same sets: no change",
  );
});

// MARK: the memoised functions

test("a thread's entries, open lines and answers are the same object until the thread changes", () => {
  const w = world();
  const root = prompt(w, "go");
  start(w, root);
  w.deliver({
    kind: 1,
    from: BOT,
    json: inThread(root, { say: "notice", markdown: "n" }),
    re: root,
  });
  const thread = channelOf(w.model).threads.get(key(root));
  assert.ok(thread);
  assert.equal(entries(thread), entries(thread), "memoised on the thread");
  assert.equal(entries(thread).length, 1);
  w.deliver({
    kind: 1,
    from: BOT,
    json: inThread(root, { say: "notice", markdown: "again" }),
    re: root,
  });
  const next = channelOf(w.model).threads.get(key(root));
  assert.ok(next && next !== thread);
  assert.equal(entries(next).length, 2, "a thread that changed is read again");
  assert.equal(entries(thread).length, 1, "and the old one keeps its own");
});

test("what the memoised functions give is typed read-only: a write is a compile error", () => {
  const never = false as boolean;
  if (never) {
    const thread = newThread("k");
    // @ts-expect-error `entries` is shared by every part that reads the thread
    entries(thread).push({ is: "unreadable", count: 1, first: {} as Message });
    // @ts-expect-error `openLines` is shared likewise
    openLines(thread).push({} as WorkLine);
    // @ts-expect-error `queued` is shared likewise
    queued(thread).add("k");
    // @ts-expect-error `answersOf` is shared likewise
    answersOf(thread).set("k", "v");
  }
});

test("a message exposes its request, memoised on the message", () => {
  const w = world();
  const root = prompt(w, "go");
  w.deliver({
    kind: 9,
    from: BOT,
    json: inThread(root, { title: "Run?", request: { type: "shell", command: "ls", folder: "." } }),
    re: root,
  });
  const [first, second] = channelOf(w.model).messages;
  assert.ok(first && second);
  assert.deepEqual(ownerRequest(second), { is: "shell", command: "ls", folder: "." });
  assert.equal(ownerRequest(second), ownerRequest(second));
  assert.equal(ownerRequest(first), undefined);
});

test("sessions are the threads a bot started, newest reply first, the key breaking a tie, and waiting counts the open requests", () => {
  const w = world();
  const [one, two] = [
    prompt(w, "one", {}, 1_700_000_100_000),
    prompt(w, "two", {}, 1_700_000_100_000),
  ];
  const word = prompt(w, "/model opus");
  start(w, one, 1_700_000_200_000);
  start(w, two, 1_700_000_300_000);
  w.deliver({
    kind: 5,
    from: BOT,
    json: inThread(word, { markdown: "Done.", session: false }),
    re: word,
  });
  // Two sessions that replied at the same time, the larger key made first: the key puts the smaller first.
  const [late, early] = [hexOf(0xbb, 16), hexOf(0xaa, 16)].map((name) =>
    w.deliver({ kind: 2, from: ALICE, json: { text: name }, to: BOT, name }),
  ) as [Ref, Ref];
  start(w, late, 1_700_000_300_000);
  start(w, early, 1_700_000_300_000);
  const channel = channelOf(w.model);
  const keys = sessions(channel).map((t) => t.key);
  assert.equal(sessions(channel), sessions(channel), "memoised on the channel");
  assert.deepEqual(
    keys,
    [key(two), key(early), key(late), key(one)],
    "the newest reply first, the key on a tie, and no word",
  );
  assert.equal(waiting(channel), 0);
  ask(w, one, "permission");
  const asked = channelOf(w.model);
  assert.equal(waiting(asked), 1);
  assert.equal(waiting(channel), 0, "the earlier channel still says what it said");
  assert.notEqual(sessions(asked), sessions(channel));
});

test("the windows and the api bots of a usages map are memoised on the map", () => {
  const w = world();
  const usage = (bot: number, o: Record<string, unknown>) => ({
    do: "usage",
    bot: filled(bot, 32),
    usage: { at: 1, session: null, week: null, ...o },
  });
  w.event("usage", usage(BOT, { session: { percent: 4, resetsAt: null } }));
  w.event("usage", usage(5, { cost: 1.5 }));
  const { usages } = w.model;
  assert.deepEqual([...windows(usages).keys()], [hexOf(BOT, 32)]);
  assert.deepEqual([...apiBots(usages)], [hexOf(5, 32)]);
  assert.equal(windows(usages), windows(usages));
  assert.equal(apiBots(usages), apiBots(usages));
  w.event("usage", usage(6, { cost: 2 }));
  assert.notEqual(apiBots(w.model.usages), apiBots(usages));
  assert.equal(apiBots(w.model.usages).size, 2);
});

test("the names of the channels leave out a deleted channel and the Panels channel, and stay the same object while those stay", () => {
  const w = world();
  const [kept, deleted, panels] = [filled(1, 32), filled(8, 32), filled(9, 32)];
  w.event("names", {
    do: "names",
    names: [
      { kind: 14, target: kept, name: "docs" },
      { kind: 14, target: deleted, name: "old" },
      { kind: 14, target: panels, name: "hidden" },
    ],
  });
  w.event("arrangement", { do: "arrangement", sections: [], panels: hexOf(9, 32), current: true });
  const first = channelNames(w.model);
  assert.deepEqual(
    [...first],
    [
      [hexOf(1, 32), "docs"],
      [hexOf(8, 32), "old"],
    ],
  );
  assert.equal(channelNames(w.model), first, "memoised on what it reads");
  // Another part of the model changes: the names are the same object.
  w.event("usage", {
    do: "usage",
    bot: filled(3, 32),
    usage: { at: 1, session: null, week: null },
  });
  assert.equal(channelNames(w.model), first);
  // A deletion of the channel's scope: its name is the log's still, and no channel of the person's now.
  w.raw({ do: "deletion", channel: deleted, scope: "channel", covered: [] });
  assert.ok(w.model.erased.has(hexOf(8, 32)));
  const after = channelNames(w.model);
  assert.deepEqual([...after], [[hexOf(1, 32), "docs"]]);
  assert.equal(w.model.names.channels.get(hexOf(8, 32)), "old", "the names log keeps it");
  // A new name for another channel gives a new map.
  w.event("names", { do: "names", names: [{ kind: 14, target: filled(4, 32), name: "new" }] });
  assert.deepEqual([...channelNames(w.model).keys()], [hexOf(1, 32), hexOf(4, 32)]);
  // The Panels channel changes: the names are made again, and the channel it no longer hides is a name of the person's.
  w.event("arrangement", { do: "arrangement", sections: [], current: true });
  assert.deepEqual([...channelNames(w.model).keys()], [hexOf(1, 32), hexOf(9, 32), hexOf(4, 32)]);
});

test("a bot's edit gives its own text of the channel new words, whichever of the two is read first, and nobody else's edit does", () => {
  const w = world();
  prompt(w, "go");
  const line = (from: number, markdown: string) =>
    w.deliver({ kind: 1, from, json: { say: "notice", markdown } });
  const edit = (from: number, re: Ref, markdown: string) =>
    w.deliver({ kind: 11, from, json: { markdown }, re });
  const texts = () => {
    const channel = channelOf(w.model);
    const listed = channel.timeline.map((at) => messageAt(channel, at) as Message);
    for (const message of listed)
      assert.equal(channel.threads.get(message.key)?.root, message, "its thread opens with it");
    return listed.flatMap(({ body }) => (body.is === "text" ? [body.markdown] : []));
  };
  const notice = line(BOT, "Restarting.");
  const hers = line(ALICE, "hers");
  edit(ALICE, notice, "not hers to change");
  edit(BOT, hers, "not the bot's to change");
  edit(ALICE, hers, "a person's text stays as it is");
  assert.deepEqual(texts(), ["Restarting.", "hers"]);
  const before = channelOf(w.model);
  edit(BOT, notice, "Restarted.");
  assert.deepEqual(texts(), ["Restarted.", "hers"]);
  assert.equal(channelOf(w.model).timeline, before.timeline, "it keeps its place in the list");
  assertReadFromScratch(w.model, "after the edit");
  // An older page brings the text after its edit was read.
  const early = w.position;
  w.position += 1;
  const at = w.view({ kind: 1, from: BOT, json: { say: "notice", markdown: "Older." } }, early);
  edit(BOT, { device: hexOf(BOT, 32), name: hexOf(at.name[0] as number, 16) }, "Newer.");
  assert.deepEqual(texts(), ["Restarted.", "hers"]);
  w.raw(at);
  assert.deepEqual(texts(), ["Restarted.", "hers", "Newer."]);
});

test("a message is found by its position in a channel held in position order", () => {
  const w = world();
  assert.equal(
    messageAt(
      readChannel(CHANNEL_HEX, [], { own: new Set(), ownBots: new Set(), goneBots: new Set() }),
      1,
    ),
    undefined,
  );
  for (const at of [10, 20, 30, 40])
    w.deliver({ kind: 1, from: ALICE, json: { markdown: "m" }, at });
  const channel = channelOf(w.model);
  for (const at of [10, 20, 30, 40]) assert.equal(messageAt(channel, at)?.position, at);
  for (const at of [0, 15, 35, 41]) assert.equal(messageAt(channel, at), undefined);
});

test("the thread a message belongs to is found by its reference, once read", () => {
  const w = world();
  const root = prompt(w, "go");
  const line = w.deliver({
    kind: 1,
    from: BOT,
    json: inThread(root, { say: "notice", markdown: "n" }),
    re: root,
  });
  const channel = channelOf(w.model);
  assert.equal(threadOf(channel, line)?.key, key(root));
  assert.equal(threadOf(channel, root)?.key, key(root));
  assert.equal(threadOf(channel, { device: hexOf(8, 32), name: hexOf(8, 16) }), undefined);
  assert.equal(refKey(line), key(line));
});

test("a channel holds only panel messages when every message is a panel request or an answer to one", () => {
  const w = world();
  const about = { channel: "ab".repeat(32) };
  const none = (c: Channel, late: ReadonlySet<string> = new Set()) =>
    holdsOnlyPanelMessages(c, late);
  assert.equal(
    none(readChannel(CHANNEL_HEX, [], { own: new Set(), ownBots: new Set(), goneBots: new Set() })),
    true,
    "a channel with none",
  );
  w.setOwnDevices([ALICE]);
  const request = w.deliver({
    kind: 2,
    from: ALICE,
    json: { text: "/files", open: true, panel: "files", about },
    to: BOT,
  });
  w.deliver({ kind: 5, from: BOT, json: { markdown: "x" }, re: request });
  assert.equal(none(channelOf(w.model)), true);
  w.deliver({ kind: 14, from: ALICE, json: { name: "Files" } });
  assert.equal(none(channelOf(w.model)), true, "a name of the channel is no ordinary message");
  w.deliver({
    kind: 9,
    from: BOT,
    json: { title: "Allow?", request: { type: "permission" } },
    re: request,
  });
  assert.equal(
    none(channelOf(w.model)),
    false,
    "only the bot's kinds 3 to 7 answer a panel request",
  );
  const plain = world();
  plain.deliver({ kind: 1, from: ALICE, json: { markdown: "an ordinary message" } });
  assert.equal(none(channelOf(plain.model)), false);
  w.deliver({ kind: 1, from: ALICE, json: { markdown: "an ordinary message" } });
  assert.equal(none(channelOf(w.model)), false);
  // An answer to a request that was deleted counts through the references the store still remembers.
  const late = world();
  const gone = { device: hexOf(ALICE, 32), name: hexOf(77, 16) };
  late.deliver({ kind: 5, from: BOT, json: { markdown: "x" }, re: gone });
  assert.equal(none(channelOf(late.model)), false);
  assert.equal(none(channelOf(late.model), new Set([refKey(gone)])), true);
});

// MARK: effects that tell the same twice

test("an effect that tells what the model holds already gives the same model", () => {
  const w = world();
  const sections = {
    do: "arrangement",
    sections: [{ id: "s", name: "Work", channels: [] }],
    current: true,
  };
  const write = {
    do: "profile-write",
    current: true,
    behind: false,
    base: true,
    notApplied: false,
  };
  const usage = {
    do: "usage",
    bot: filled(BOT, 32),
    usage: { at: 1, session: null, week: null, cost: 2 },
  };
  const profile = {
    do: "profile",
    bot: filled(BOT, 32),
    profile: { name: "mini", folders: ["a"] },
  };
  for (const [event, effect] of [
    ["arrangement", sections],
    ["profile-write", write],
    ["usage", usage],
    ["profile", profile],
  ] as const) {
    w.event(event, effect);
    const once = w.model;
    w.event(event, effect);
    assert.equal(w.model, once, `${event} told twice`);
  }
  const names = new Map([[hexOf(BOT, 32), "mini"]]);
  const avatars = new Map([[hexOf(BOT, 32), new Uint8Array([1, 2])]]);
  const held = setBotAvatars(setBotNames(w.model, names), avatars);
  assert.notEqual(held, w.model);
  assert.equal(setBotNames(held, new Map(names)), held, "the same display names");
  assert.equal(setBotAvatars(held, new Map([[hexOf(BOT, 32), new Uint8Array([1, 2])]])), held);
});

const bot = (n: number) => hexOf(n, 32);

test("an avatar or a name that did not change keeps its object when the store hands in the whole map again with another one changed", () => {
  const [a, b] = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])];
  const avatars = setBotAvatars(
    emptyReading(),
    new Map([
      [bot(1), a],
      [bot(2), b],
    ]),
  );
  const next = setBotAvatars(
    avatars,
    new Map([
      [bot(1), new Uint8Array([1, 2, 3])],
      [bot(2), new Uint8Array([9])],
    ]),
  );
  assert.notEqual(next.botAvatars, avatars.botAvatars);
  assert.equal(next.botAvatars.get(bot(1)), a, "the avatar that did not change is the old object");
  assert.deepEqual([...(next.botAvatars.get(bot(2)) ?? [])], [9]);
  const names = setBotNames(
    emptyReading(),
    new Map([
      [bot(1), "a"],
      [bot(2), "b"],
    ]),
  );
  const renamed = setBotNames(
    names,
    new Map([
      [bot(1), "a"],
      [bot(2), "c"],
    ]),
  );
  assert.deepEqual(
    [...renamed.botNames],
    [
      [bot(1), "a"],
      [bot(2), "c"],
    ],
  );
});

test("the model holds a copy of the map the pairing store gave it, which the store may write later", () => {
  const names = new Map([[bot(1), "x"]]);
  const named = setBotNames(emptyReading(), names);
  names.set(bot(2), "y");
  assert.equal(named.botNames.size, 1, "a later write of the caller is not in the state");
  const avatars = new Map([[bot(1), new Uint8Array([1])]]);
  const drawn = setBotAvatars(emptyReading(), avatars);
  avatars.set(bot(2), new Uint8Array([2]));
  assert.equal(drawn.botAvatars.size, 1);
  // The same holds when the state keeps the old map's parts and the map changed.
  const next = new Map(names);
  const second = setBotNames(named, next);
  next.delete(bot(1));
  assert.equal(second.botNames.size, 2);
});

test("a bot's folders that canonical equivalence takes for one (as Swift's String does) are one, the first spelling kept", () => {
  const [composed, decomposed] = ["caf\u00e9", "cafe\u0301"];
  assert.notEqual(composed, decomposed);
  const effect = (folders: string[]) => ({
    do: "profile",
    bot: filled(BOT, 32),
    profile: { name: "mini", folders },
  });
  const first = takeProfile(emptyReading(), effect([decomposed, composed, "a", "a"]));
  assert.deepEqual(first.profiles.get(hexOf(BOT, 32))?.folders, [decomposed, "a"]);
  const second = takeProfile(emptyReading(), effect([composed, decomposed]));
  assert.deepEqual(second.profiles.get(hexOf(BOT, 32))?.folders, [composed]);
});

test("a bot's profile carries the account's login mark when it is exactly signed-out", () => {
  const effect = (login: unknown) => ({
    do: "profile",
    bot: filled(BOT, 32),
    profile: { name: "mini", account: { name: "a@example.com", plan: "Claude Max", login } },
  });
  const profile = (login: unknown) =>
    takeProfile(emptyReading(), effect(login)).profiles.get(hexOf(BOT, 32));
  assert.equal(profile("signed-out")?.login, "signed-out");
  assert.equal(profile("signed-out")?.plan, "Claude Max");
  for (const other of [undefined, "expired", null, true, ""])
    assert.equal(profile(other)?.login, undefined, String(other));
});

test("a bot's profile carries the account's login end when it is a safe integer of 0 or more", () => {
  const profile = (loginEndsAt: unknown) =>
    takeProfile(emptyReading(), {
      do: "profile",
      bot: filled(BOT, 32),
      profile: {
        name: "mini",
        account: { name: "a@example.com", plan: "Claude Max", loginEndsAt },
      },
    }).profiles.get(hexOf(BOT, 32));
  assert.equal(profile(1_797_351_599_863)?.loginEndsAt, 1_797_351_599_863);
  assert.equal(profile(0)?.loginEndsAt, 0);
  for (const other of [undefined, null, -1, 1.5, "1797351599863", true, Number.NaN, 2 ** 53])
    assert.equal(profile(other)?.loginEndsAt, undefined, String(other));
  assert.equal(profile(undefined) && "loginEndsAt" in (profile(undefined) as object), false);
});

test("the profile shown keeps its object while the names and the write state it stands on keep theirs", () => {
  const w = world();
  w.event("names", { do: "names", names: [{ kind: 15, target: filled(2, 32), name: "Ada" }] });
  const shown = w.model.profileShown;
  assert.equal(shown.name, "Ada");
  // A channel name changes the names, and the profile shown is made again: the same values, so the same object.
  w.event("names", { do: "names", names: [{ kind: 14, target: filled(1, 32), name: "docs" }] });
  assert.notEqual(w.model.names, undefined);
  assert.equal(w.model.profileShown, shown);
});

test("the person's name and picture are the first the names hold, and the model starts at generation 0", () => {
  const names = {
    channels: new Map(),
    persons: new Map([
      [hexOf(2, 32), "first"],
      [hexOf(5, 32), "second"],
    ]),
    personIcons: new Map([
      [hexOf(2, 32), new Uint8Array([1])],
      [hexOf(5, 32), new Uint8Array([2])],
    ]),
    devices: new Map(),
  };
  assert.equal(personName(names), "first");
  assert.deepEqual([...(personIcon(names) ?? [])], [1]);
  assert.equal(emptyReading().generation, 0);
  assert.equal(personName({ ...names, persons: new Map() }), undefined);
});
