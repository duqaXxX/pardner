/**
 * The replay log against the page's own reducer (P1 design 2.8): a window that hears `link:sync`'s replay after N events holds the
 * whole reading of a window that heard all N, and the log keeps no text of a message a deletion, a drop or a reset took.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DevicesState, Reading } from "../../../app/host-interface.ts";
import { ReplayLog } from "../../../app/link/replay-log.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import type { DeletionView, MessageView } from "../../../src/protocol/index.ts";
import { stillHeld } from "../../support/heap.ts";
import { fakeLink, taken } from "../reading/fake-link.ts";
import { filled, hexOf, messageView, type ViewOptions } from "../reading/fixtures.ts";
import { batch } from "../search/rig.ts";

const ALICE = 3;
const BOT = 8;
const GENERAL = 1;
const OTHER = 4;

/** A message of `channel` at `position`, named by its position. */
const view = (
  position: number,
  content: unknown,
  { channel = GENERAL, ...options }: Partial<ViewOptions> & { channel?: number } = {},
): MessageView => ({
  ...messageView({ sender: ALICE, name: position, position, text: content, ...options }),
  channel: filled(channel, 32),
});
const text = (position: number, markdown: string, channel = GENERAL) =>
  view(position, { markdown }, { channel });
const prompt = (position: number) => view(position, { text: "go" }, { row: "prompt", to: BOT });
const state = (position: number, folder: string) =>
  view(
    position,
    {
      folder,
      state: "usable",
      defaults: { model: "m", effort: "e", mode: "normal" },
      working: [],
      github: true,
    },
    { row: "channel", sender: BOT },
  );
const ref = (sender: number, name: number) => ({
  device: filled(sender, 32),
  name: filled(name, 16),
});
const delivered = (...views: unknown[]) => ({ is: "delivered", views }) as Reading;
const channelDeleted = (channel: number): DeletionView => ({
  do: "deletion",
  channel: filled(channel, 32),
  scope: "channel",
  covered: [],
});
const messagesDeleted = (channel: number, ...names: number[]): DeletionView => ({
  do: "deletion",
  channel: filled(channel, 32),
  scope: "messages",
  covered: names.map((name) => ref(ALICE, name)),
});
const dropped = (channel: number, ...gone: ReturnType<typeof ref>[]) =>
  ({ is: "dropped", value: { channel: filled(channel, 32), gone } }) as Reading;
const names = (
  ...entries: [row: "channel-name" | "person" | "device", target: number, name: string | null][]
) =>
  ({
    is: "names",
    value: {
      do: "names",
      names: entries.map(([row, target, name]) => ({
        row,
        target: filled(target, 32),
        name,
        ...(row === "person" && { icon: name === null ? null : filled(2, 8) }),
      })),
    },
  }) as Reading;
const profile = (bot: number, name: string | null) =>
  ({
    is: "profile",
    value: { do: "profile", bot: filled(bot, 32), profile: name === null ? null : { name } },
  }) as Reading;
const usage = (bot: number, cost: number | null) =>
  ({
    is: "usage",
    value: {
      do: "usage",
      bot: filled(bot, 32),
      usage: cost === null ? null : { at: 1_700_000_000_000, cost },
    },
  }) as Reading;
const arrangement = (panels: string | null) =>
  ({
    is: "arrangement",
    value: {
      do: "arrangement",
      sections: [{ id: "a", name: "Work", channels: [hexOf(GENERAL, 32)], parent: null }],
      panels,
      current: true,
      behind: false,
    },
  }) as Reading;
const profileWrite = (name: string | null) =>
  ({
    is: "profile-write",
    value: {
      do: "profile-write",
      current: true,
      behind: false,
      base: true,
      pending: name === null ? null : { name, icon: null },
    },
  }) as Reading;
const changed = { do: "incarnation", incarnation: filled(1, 16), first: false, changed: true };
const rest = { do: "rest", first: false };

const DEVICES: DevicesState = {
  rows: [
    { id: hexOf(ALICE, 32), kind: "app", active: true },
    { id: hexOf(BOT, 32), kind: "bot", active: true },
  ] as DevicesState["rows"],
  pendingEntry: false,
  removing: [],
  seenTogether: false,
  notes: {},
  avatars: {},
  cards: {},
};

/** A session through every event the log treats on its own: deletions, drops, a changed incarnation, `unreached` and a reset. */
const SESSION: Reading[] = [
  { is: "reset" },
  names(
    ["channel-name", GENERAL, "general"],
    ["channel-name", OTHER, "other"],
    ["person", ALICE, "Alice"],
  ),
  arrangement(null),
  profileWrite(null),
  profile(BOT, "mini"),
  usage(BOT, 10),
  delivered(
    { ...changed, first: true, changed: false },
    prompt(10),
    view(11, {}, { row: "piece", sender: BOT, re: [ALICE, 10] }),
    state(12, "/srv/code/demo"),
    text(13, "thirteen"),
    text(14, "fourteen"),
    text(20, "elsewhere", OTHER),
  ),
  { is: "loaded" },
  { is: "settled" },
  { is: "states" },
  { is: "page", value: { do: "page", page: 1, channel: filled(GENERAL, 32), done: false } },
  { is: "found", value: batch(1) },
  // An older page, then a message delivered again at its own place, opened this time.
  delivered(text(5, "five"), text(6, "six")),
  delivered(view(21, undefined, { channel: OTHER })),
  delivered({ ...text(21, "opened", OTHER), again: true }),
  names(["channel-name", GENERAL, "renamed"], ["device", BOT, "mini"]),
  names(["channel-name", OTHER, null]),
  profile(BOT, "studio"),
  usage(BOT, 20),
  profileWrite("Al"),
  arrangement(hexOf(OTHER, 32)),
  delivered(channelDeleted(OTHER)),
  // A view of a channel after its deletion makes the channel again, still in `erased` (R plan 0).
  delivered(text(30, "late", OTHER)),
  delivered(messagesDeleted(GENERAL, 13)),
  // The bot's state of the channel stays through a drop that names it.
  dropped(GENERAL, ref(ALICE, 5), ref(BOT, 12)),
  // Every message of a channel gone: the channel stays, empty, by a deletion and by a drop.
  delivered(messagesDeleted(OTHER, 30)),
  delivered(text(40, "alone", 6)),
  dropped(6, ref(ALICE, 40)),
  profile(BOT, null),
  usage(BOT, null),
  delivered(changed),
  delivered(rest),
  { is: "loaded" },
  { is: "unreached" },
  delivered({ do: "refused", reason: 1 }),
  { is: "reset" },
  delivered(text(50, "fifty")),
  { is: "unreached" },
  { is: "loaded" },
];

/** What a window holds once it took `events`: the reading but for the count of resets it heard, and where the link stands. */
async function windowOf(events: readonly Reading[]) {
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: link.host });
  link.devices(DEVICES);
  for (const event of events) link.reading(event);
  await taken(link, store, { is: "found", value: batch(1) });
  const { reading, history } = store.snapshot();
  const { loaded, settled, stated, current, stopped, startEnded } = history;
  const said = { loaded, settled, stated, current, stopped, startEnded };
  return { reading: { ...reading, generation: 0 }, ...said };
}

const logOf = (events: readonly Reading[]): ReplayLog => {
  const log = new ReplayLog();
  for (const event of events) log.take(event);
  return log;
};

test("a window fed by the replay after any number of events holds what a window that heard them all holds", async () => {
  for (let n = 0; n <= SESSION.length; n++) {
    const heard = SESSION.slice(0, n);
    assert.deepStrictEqual(
      await windowOf(logOf(heard).replay()),
      await windowOf([{ is: "reset" }, ...heard]),
      `after ${n} events`,
    );
  }
});

test("a channel whose deletion was refused is held again and no longer erased, also by a window opened late", async () => {
  const channelBack = (channel: number) => ({ do: "channel-back", channel: filled(channel, 32) });
  const id = hexOf(OTHER, 32);
  // With a message, which the link asks again, and with none, which nothing else would bring back.
  for (const again of [[text(20, "elsewhere", OTHER)], []]) {
    const heard = [
      delivered(text(20, "elsewhere", OTHER)),
      delivered(channelDeleted(OTHER)),
      delivered(channelBack(OTHER), ...again),
    ];
    const live = await windowOf([{ is: "reset" }, ...heard]);
    assert.deepEqual([...live.reading.erased], []);
    assert.equal(live.reading.channels.get(id)?.messages.length, again.length);
    assert.deepEqual(await windowOf(logOf(heard).replay()), live);
  }
});

test("a window that draws no message forgets a channel erased and holds no channel for one that is back", () => {
  const link = fakeLink();
  const store = startReading(link.host, { messages: false });
  link.devices(DEVICES);
  link.reading(delivered(channelDeleted(OTHER)));
  assert.equal(store.snapshot().reading.erased.size, 1);
  link.reading(delivered({ do: "channel-back", channel: filled(OTHER, 32) }));
  assert.equal(store.snapshot().reading.erased.size, 0);
  assert.equal(store.snapshot().reading.channels.size, 0);
});

test("the session of the test reaches what it is about", async () => {
  const early = (await windowOf(SESSION.slice(0, 20))).reading;
  assert.deepEqual([early.profiles.size, early.usages.size], [1, 1]);
  const at = SESSION.findLastIndex((event) => event.is === "reset");
  const { reading, loaded, stopped } = await windowOf(SESSION.slice(0, at));
  const general = reading.channels.get(hexOf(GENERAL, 32));
  assert.equal(general?.bound.size, 1);
  assert.equal(general?.defaults.size, 1);
  assert.equal(general?.github.size, 1);
  assert.deepEqual(
    general?.messages.map((m) => m.position),
    [6, 10, 11, 12, 14],
  );
  assert.deepEqual([...reading.erased], [hexOf(OTHER, 32)]);
  assert.equal(reading.channels.get(hexOf(OTHER, 32))?.messages.length, 0);
  assert.equal(reading.channels.get(hexOf(6, 32))?.messages.length, 0);
  assert.equal(reading.names.channels.get(hexOf(GENERAL, 32)), "renamed");
  assert.deepEqual([loaded, stopped], [true, true]);
});

test("a `loaded` that came before a changed incarnation is not replayed, one after it is", async () => {
  const before = [{ is: "loaded" } as const, delivered(changed)];
  assert.equal(
    logOf(before)
      .replay()
      .some((event) => event.is === "loaded"),
    false,
  );
  assert.equal((await windowOf(logOf(before).replay())).loaded, false);
  const after = [...before, { is: "loaded" } as const];
  assert.equal((await windowOf(logOf(after).replay())).loaded, true);
});

test("a `states` is replayed with its `loaded`, and not past a changed incarnation", async () => {
  const heard = [{ is: "loaded" }, { is: "states" }] as const;
  assert.equal((await windowOf(logOf(heard).replay())).stated, true);
  const before = [...heard, delivered(changed)];
  assert.deepEqual(
    logOf(before)
      .replay()
      .filter((event) => event.is === "states"),
    [],
  );
  assert.equal((await windowOf([{ is: "reset" }, ...before])).stated, false);
  assert.equal((await windowOf(logOf(before).replay())).stated, false);
  assert.equal((await windowOf(logOf([...before, { is: "states" }]).replay())).stated, true);
});

test("a window opened while the relay's answers are on their way takes the copy's `states` as such, and the relay's after `settled`", async () => {
  const marks = (heard: readonly Reading[]) =>
    windowOf(logOf(heard).replay()).then(({ settled, stated, current }) => [
      settled,
      stated,
      current,
    ]);
  const copied = [{ is: "loaded" }, { is: "states" }, { is: "loaded" }] as const;
  assert.deepEqual(await marks(copied), [false, true, false]);
  const settled = [...copied, { is: "settled" }] as const;
  assert.deepEqual(await marks(settled), [true, true, false]);
  const stated = [...settled, { is: "states" }] as const;
  assert.deepEqual(await marks(stated), [true, true, true]);
  assert.deepEqual(await marks([...stated, delivered(changed)]), [false, false, false]);
});

test("the replay starts with a reset and holds no `page` and no `found`", () => {
  assert.deepEqual(new ReplayLog().replay(), [{ is: "reset" }]);
  const replay = logOf(SESSION.slice(0, 12)).replay();
  assert.deepEqual(replay[0], { is: "reset" });
  assert.equal(
    replay.some((event) => event.is === "page" || event.is === "found"),
    false,
  );
});

test("a replay asked again says the same, and changes nothing of the log", () => {
  const log = logOf(SESSION.slice(0, 27));
  const first = log.replay();
  assert.deepStrictEqual(log.replay(), first);
});

test("a dial that reaches the relay drops what said to update, as it drops a refusal", () => {
  const said = [delivered({ do: "update-needed" }), delivered({ do: "refused", reason: 1 })];
  assert.deepEqual(logOf([...said, { is: "reached" }]).replay(), [{ is: "reset" }]);
  assert.deepEqual(logOf(said).replay().at(-1), {
    is: "delivered",
    views: [{ do: "update-needed" }, { do: "refused", reason: 1 }],
  });
});

test("what the link says of itself again and again is kept once", () => {
  const log = logOf(Array.from({ length: 100 }, () => delivered(rest)));
  assert.deepStrictEqual(log.replay(), [{ is: "reset" }, delivered(rest)]);
});

test("no text of a message a deletion, a drop or a reset took is left in the log", () => {
  const log = logOf([
    delivered(text(1, "deleted-marker"), text(2, "dropped-marker"), text(3, "kept-marker")),
    delivered(text(4, "channel-marker", OTHER)),
    delivered(messagesDeleted(GENERAL, 1)),
    dropped(GENERAL, ref(ALICE, 2)),
    delivered(channelDeleted(OTHER)),
  ]);
  const held = () => JSON.stringify(log.replay());
  assert.match(held(), /kept-marker/);
  assert.doesNotMatch(held(), /deleted-marker|dropped-marker|channel-marker/);
  log.take({ is: "reset" });
  assert.doesNotMatch(held(), /marker/);
});

test("the log lets go of the very view of a deleted message, its channel's id included", async () => {
  const log = new ReplayLog();
  const refs = ((): Record<string, WeakRef<object>> => {
    const gone = text(1, "gone");
    log.take(delivered(gone));
    return { view: new WeakRef(gone), channel: new WeakRef(gone.channel) };
  })();
  log.take(delivered(messagesDeleted(GENERAL, 1)));
  assert.deepEqual(await stillHeld(refs), []);
});
