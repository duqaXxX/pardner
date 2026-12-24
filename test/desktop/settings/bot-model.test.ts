/**
 * The `Edit bot` form's state, over calls the test records and answers (the form's
 * cases, the picture's among them). A form closed or opened on another
 * bot is another page, so no case drops an answer of the one before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArgOf, DeviceRow, DevicesState, Results } from "../../../app/host-interface.ts";
import { createBotModel, hasAvatar } from "../../../app/pages/settings/bot-model.ts";
import type { Made, PictureSource } from "../../../app/pages/settings/picture.ts";
import {
  emptyReading,
  type ReadingState,
  setBotAvatars,
  setBotCards,
  takeProfile,
} from "../../../app/pages/shared/reading/reading.ts";
import { fromHex } from "../../../src/protocol/bytes.ts";
import { DEVICES } from "../form/form-page.ts";

type Request = ArgOf<"bots:set-note">;
type Outcome = Results["bots:set-note"];

const BOT = "02".repeat(32);
const OTHER = "03".repeat(32);
const A = new Uint8Array([1, 2]);
const NOT_SAVED = "Pardner could not save the changes. Try again.";
const NOT_READY = "Pardner is still reading your devices. Try again in a moment.";
const GONE = "This bot is no longer in your devices.";

const row = (id: string, more: Partial<DeviceRow> = {}): DeviceRow => ({
  ...(DEVICES.rows[0] as DeviceRow),
  id,
  kind: "bot",
  isThisMac: false,
  ...more,
});
const devices = (more: Partial<DevicesState> = {}): DevicesState => ({
  ...DEVICES,
  rows: [...DEVICES.rows, row(BOT), row(OTHER)],
  ...more,
});

function gate<T>() {
  let open = (_: T) => {};
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

/** What a form's reading holds of `list`, with the profile of BOT carrying `card`; `"none"`: no profile read. */
function readingOf(list: DevicesState, card: unknown): ReadingState {
  let reading = setBotAvatars(emptyReading(), new Map(Object.entries(list.avatars)));
  reading = setBotCards(reading, new Map(Object.entries(list.cards)));
  if (card === "none") return reading;
  return takeProfile(reading, {
    do: "profile",
    bot: fromHex(BOT),
    profile: { name: "mini", ...(card !== undefined && { card }) },
  });
}

function rig(
  state: DevicesState | undefined = devices(),
  bot = BOT,
  { card, loaded = true }: { card?: unknown; loaded?: boolean } = {},
) {
  const asked: Request[] = [];
  const cardAsked: ArgOf<"bots:set-card">[] = [];
  const madeFor: boolean[] = [];
  const calls = {
    answer: (_: Request): Outcome | Promise<Outcome> => "saved",
    cardAnswer: (_: ArgOf<"bots:set-card">): Outcome | Promise<Outcome> => "saved",
    made: (_: PictureSource): Made | Promise<Made> => ({ bytes: A }),
  };
  let held = { list: state, card, loaded };
  const reading = () => readingOf(held.list ?? devices(), held.card);
  const model = createBotModel(bot, {
    set: async (request) => {
      asked.push(request);
      return calls.answer(request);
    },
    setCard: async (request) => {
      cardAsked.push(request);
      return calls.cardAnswer(request);
    },
    takesCard: () => reading().profiles.get(bot)?.card !== undefined,
    picture: async (source, forCard) => {
      madeFor.push(forCard);
      return calls.made(source);
    },
  });
  /** A change of what the window hears: the list, the bot's profile or the history's end. */
  const hear = (change: Partial<typeof held> = {}) => {
    held = { ...held, ...change };
    if (held.list) model.fill(held.list, reading(), held.loaded);
  };
  hear();
  const source: PictureSource = { size: 1, read: async () => A };
  return {
    model,
    asked,
    cardAsked,
    madeFor,
    calls,
    source,
    hear,
    state: () => model.get(),
    settled,
    async commit() {
      model.commit();
      await settled();
    },
    async choose(bytes: Uint8Array = A) {
      calls.made = () => ({ bytes });
      await model.choose(source);
      await settled();
    },
    async remove() {
      model.removeAvatar();
      await settled();
    },
  };
}

const noted = (note: { name?: string; description?: string }) =>
  devices({ notes: { [BOT]: note } });

test("the form is filled with what was set, once, and only for an active bot", async () => {
  const r = rig(noted({ name: "Study", description: "In the study" }));
  assert.equal(r.state().filled, true);
  assert.deepEqual([r.state().name, r.state().description], ["Study", "In the study"]);
  await r.commit();
  assert.deepEqual(r.asked, [], "nothing changed");
  r.model.type("name", "Den");
  r.hear({ list: noted({ name: "Elsewhere" }) });
  assert.equal(r.state().name, "Den", "a later list does not take what is typed");

  const unread = rig(devices({ rows: [] }));
  assert.equal(unread.state().filled, false);
  assert.equal(unread.state().problem, undefined);
  unread.hear({ list: devices() });
  assert.equal(unread.state().filled, true);
});

test("a Mac, a removed bot and an unknown id fill no form, and say so", async () => {
  for (const [state, bot] of [
    [devices(), "01".repeat(32)],
    [devices({ rows: [row(BOT, { active: false })] }), BOT],
    [devices(), "09".repeat(32)],
  ] as const) {
    const r = rig(state, bot);
    assert.equal(r.state().filled, false);
    assert.equal(r.state().problem, GONE);
    r.model.type("name", "Den");
    await r.commit();
    await r.choose();
    await r.remove();
    assert.deepEqual(r.asked, []);
  }
});

test("a commit keeps a good change once, trimmed and composed, and a cleared field is none", async () => {
  const r = rig(noted({ name: "Study", description: "In the study" }));
  r.model.type("name", "  Cafe\u{301} \n");
  await r.commit();
  await r.commit();
  assert.deepEqual(r.asked, [{ bot: BOT, name: "Caf\u{E9}", description: "In the study" }]);
  r.model.type("name", "");
  r.model.type("description", "  ");
  await r.commit();
  assert.deepEqual(r.asked[1], { bot: BOT });
});

test("a field that breaks its rule writes nothing, the other's change included", async () => {
  const r = rig();
  r.model.type("name", "Claude Code");
  r.model.type("description", "A good line");
  await r.commit();
  r.model.type("name", "Study");
  r.model.type("description", "two\u{2028}lines");
  await r.commit();
  assert.deepEqual(r.asked, []);
});

test("a call is posted at once, without waiting for the one before it, in the order asked", async () => {
  const r = rig();
  const first = gate<Outcome>();
  r.calls.answer = (request) => (request.name === "Den" ? first.promise : "saved");
  r.model.type("name", "Den");
  r.model.commit();
  r.model.type("name", "Hall");
  r.model.commit();
  assert.deepEqual(
    r.asked.map((request) => request.name),
    ["Den", "Hall"],
    "a closing window waits for no answer: the link serves them in the order they come",
  );
  first.open("saved");
});

test("a commit the store refused says so and is asked again", async () => {
  const r = rig();
  r.calls.answer = () => "not-saved";
  r.model.type("name", "Den");
  await r.commit();
  assert.equal(r.state().problem, NOT_SAVED);
  r.calls.answer = () => "saved";
  await r.commit();
  assert.equal(r.state().problem, undefined);
  assert.equal(r.asked.length, 2);
  await r.commit();
  assert.equal(r.asked.length, 2, "not a third time once kept");
});

test("typing in a field takes the line of a failed save away", async () => {
  const form = rig();
  form.calls.answer = () => "not-saved";
  form.model.type("name", "Den");
  await form.commit();
  assert.equal(form.state().problem, NOT_SAVED);
  form.model.type("description", "By the door");
  assert.equal(form.state().problem, undefined);
});

test("each answer has its sentence, and a request that fails says it was not saved", async () => {
  for (const [answer, line] of [
    ["not-saved", NOT_SAVED],
    ["not-ready", NOT_READY],
    ["not-a-bot", GONE],
    ["rejects", NOT_SAVED],
  ] as const) {
    const r = rig();
    r.calls.answer = () => (answer === "rejects" ? Promise.reject(new Error("x")) : answer);
    r.model.type("name", "Den");
    await r.commit();
    assert.equal(r.state().problem, line);
  }
});

test("a refused commit that a later one overtook leaves the later one's state", async () => {
  const r = rig(noted({ name: "Study" }));
  r.calls.answer = (request) => (request.name === "Den" ? "not-saved" : "saved");
  r.model.type("name", "Den");
  r.model.commit();
  r.model.type("name", "Hall");
  await r.commit();
  assert.equal(r.state().problem, undefined);
  r.model.type("name", "Study");
  await r.commit();
  assert.deepEqual(
    r.asked.map((request) => request.name),
    ["Den", "Hall", "Study"],
  );
});

test("a chosen picture is saved at once with the fields last asked, not the ones being typed", async () => {
  const r = rig();
  assert.equal(hasAvatar(r.state()), false);
  r.model.type("name", "Den");
  r.model.commit();
  r.model.type("name", "Typing");
  await r.choose();
  assert.deepEqual(r.asked, [
    { bot: BOT, name: "Den" },
    { bot: BOT, name: "Den", avatar: A },
  ]);
  assert.equal(hasAvatar(r.state()), true);
});

test("a refused file says why and keeps the last choice, and a good one takes the line back", async () => {
  const r = rig();
  await r.choose();
  r.calls.made = () => ({ refused: "unreadable" });
  await r.model.choose(r.source);
  assert.equal(r.state().avatarProblem, "Pardner cannot read this file as an image.");
  assert.deepEqual(r.state().avatar, A);
  r.calls.made = () => Promise.reject(new Error("boom"));
  await r.model.choose(r.source);
  assert.equal(r.state().avatarProblem, "Pardner cannot read this file as an image.");
  await r.choose();
  assert.equal(r.state().avatarProblem, undefined);
});

test("an earlier import that ends later, and one still running at Remove, are dropped", async () => {
  const r = rig();
  const slow = gate<Made>();
  r.calls.made = () => slow.promise;
  const first = r.model.choose(r.source);
  await r.choose(new Uint8Array([9]));
  slow.open({ bytes: A });
  await first;
  assert.deepEqual(r.state().avatar, new Uint8Array([9]));

  const none = rig();
  const held = gate<Made>();
  none.calls.made = () => held.promise;
  const running = none.model.choose(none.source);
  await none.remove();
  held.open({ bytes: A });
  await running;
  assert.equal(none.state().avatar, undefined);
  assert.deepEqual(none.asked, [], "nothing to remove asks nothing of the store");
});

test("Remove takes away the avatar the bot has or the one just chosen, at once", async () => {
  const r = rig(devices({ avatars: { [BOT]: A } }));
  assert.equal(hasAvatar(r.state()), true);
  await r.remove();
  assert.equal(hasAvatar(r.state()), false);
  await r.choose();
  await r.remove();
  assert.deepEqual(
    r.asked.map((request) => request.avatar),
    ["remove", A, "remove"],
  );
});

test("a refused chosen picture is dropped, and none is offered for removal", async () => {
  const r = rig();
  r.calls.answer = () => "not-saved";
  await r.choose();
  assert.equal(r.state().avatar, undefined);
  assert.equal(hasAvatar(r.state()), false);
  assert.equal(r.state().problem, NOT_SAVED);
});

test("a refused Remove puts the picture back, also when a name commit overtook it", async () => {
  const r = rig(devices({ avatars: { [BOT]: A } }));
  const removal = gate<Outcome>();
  r.calls.answer = (request) => (request.avatar === "remove" ? removal.promise : "saved");
  r.model.removeAvatar();
  r.model.type("name", "Hall");
  r.model.commit();
  removal.open("not-saved");
  await settled();
  assert.equal(r.state().avatar, undefined);
  assert.equal(hasAvatar(r.state()), true);
  assert.equal(r.state().problem, NOT_SAVED);
});

// MARK: a bot that takes a card

const CARD = { name: "Card", description: "Card line" };

test("the form waits for the bot's profile, or for a reading loaded with none, and fills with what is drawn", async () => {
  const waiting = rig(noted({ name: "Old", description: "Old line" }), BOT, {
    card: "none",
    loaded: false,
  });
  assert.equal(waiting.state().filled, false);
  assert.equal(waiting.state().problem, undefined);
  waiting.hear({ card: CARD });
  assert.deepEqual([waiting.state().name, waiting.state().description], ["Card", "Card line"]);

  const none = rig(noted({ name: "Old" }), BOT, { card: "none", loaded: false });
  none.hear({ loaded: true });
  assert.equal(none.state().name, "Old");

  const pending = rig(
    devices({
      notes: { [BOT]: { name: "Old", description: "Old line" } },
      cards: { [BOT]: { name: "Rosie", description: null } },
    }),
    BOT,
    { card: CARD },
  );
  assert.deepEqual([pending.state().name, pending.state().description], ["Rosie", ""]);
  await pending.commit();
  assert.deepEqual(pending.cardAsked, []);
  // A card that holds no name leaves the field empty: the handle is the placeholder, not a value.
  const removed = rig(noted({ name: "Old" }), BOT, { card: {} });
  assert.equal(removed.state().name, "");
  const empty = rig(noted({ name: "Old" }), BOT, { card: true });
  assert.equal(empty.state().name, "Old");
});

test("a commit to a bot with a card sends the changed fields alone, a cleared one as null, and no note", async () => {
  const r = rig(devices(), BOT, { card: CARD });
  await r.commit();
  r.model.type("name", " Rosie ");
  await r.commit();
  r.model.type("description", "");
  await r.commit();
  await r.commit();
  assert.deepEqual(r.cardAsked, [
    { bot: BOT, name: "Rosie" },
    { bot: BOT, description: null },
  ]);
  assert.deepEqual(r.asked, []);
});

test("a form open before the bot's first profile sends what differs from the last asked through the card, once the profile has one", async () => {
  const r = rig(noted({ name: "Old", description: "Old line" }), BOT, { card: "none" });
  r.model.type("name", "Den");
  await r.commit();
  assert.deepEqual(r.asked, [{ bot: BOT, name: "Den", description: "Old line" }]);
  r.hear({ card: true });
  r.model.type("description", "By the door");
  await r.commit();
  await r.choose();
  await r.remove();
  assert.deepEqual(r.cardAsked, [
    { bot: BOT, description: "By the door" },
    { bot: BOT, picture: A },
    { bot: BOT, picture: null },
  ]);
  assert.equal(r.asked.length, 1);
  assert.deepEqual(r.madeFor, [true]);
});

test("a refused card commit says so and is asked again; an overtaken one is not", async () => {
  const r = rig(devices(), BOT, { card: CARD });
  r.calls.cardAnswer = () => "not-saved";
  r.model.type("name", "Den");
  await r.commit();
  assert.equal(r.state().problem, NOT_SAVED);
  r.calls.cardAnswer = () => "saved";
  await r.commit();
  await r.commit();
  assert.deepEqual(r.cardAsked, [
    { bot: BOT, name: "Den" },
    { bot: BOT, name: "Den" },
  ]);
  const first = gate<Outcome>();
  r.calls.cardAnswer = (request) => (request.name === "Hall" ? first.promise : "saved");
  r.model.type("name", "Hall");
  r.model.commit();
  r.model.type("name", "Attic");
  await r.commit();
  first.open("not-saved");
  await settled();
  assert.equal(r.state().problem, undefined);
  await r.commit();
  assert.equal(r.cardAsked.length, 4, "Attic is kept: nothing more is asked");
});

test("Remove is offered while a picture of the owner's is drawn, and a refused one puts it back", async () => {
  const drawn = (list: DevicesState, card: unknown) => hasAvatar(rig(list, BOT, { card }).state());
  const old = devices({ avatars: { [BOT]: A } });
  assert.equal(drawn(old, {}), false, "a card with no picture: the old copy is out");
  assert.equal(drawn(devices(), { picture: true }), true);
  assert.equal(drawn(old, true), true);
  assert.equal(drawn(devices({ cards: { [BOT]: { picture: null } } }), { picture: true }), false);

  const r = rig(devices(), BOT, { card: {} });
  r.hear({ card: { picture: true } });
  assert.equal(hasAvatar(r.state()), true, "it follows what is heard");
  r.calls.cardAnswer = () => "not-saved";
  await r.remove();
  assert.equal(r.state().avatar, undefined);
  assert.equal(hasAvatar(r.state()), true);
  assert.equal(r.state().problem, NOT_SAVED);
});

test("a picture made while the bot's card arrives is made again at the profile's limit", async () => {
  const r = rig(devices(), BOT, { card: "none" });
  const made = gate<Made>();
  r.calls.made = () => made.promise;
  const choosing = r.model.choose(r.source);
  r.hear({ card: true });
  r.calls.made = () => ({ bytes: new Uint8Array([7]) });
  made.open({ bytes: A });
  await choosing;
  await settled();
  assert.deepEqual(r.madeFor, [false, true]);
  assert.deepEqual(r.cardAsked, [{ bot: BOT, picture: new Uint8Array([7]) }]);
  assert.deepEqual(r.asked, []);
});

test("a refused choice does not undo a later Remove", async () => {
  const r = rig(devices({ avatars: { [BOT]: A } }));
  const choice = gate<Outcome>();
  r.calls.answer = (request) => (request.avatar === "remove" ? "saved" : choice.promise);
  await r.choose();
  await r.remove();
  choice.open("not-saved");
  await settled();
  assert.equal(r.state().avatar, "remove");
});
