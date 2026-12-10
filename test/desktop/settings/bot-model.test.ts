/**
 * The `Edit bot` form's state, over calls the test records and answers (the cases of Swift's
 * `BotAvatarFormTests` and of the Edit form in `BotNamingTests`). A form closed or opened on another
 * bot is another page, so no case drops an answer of the one before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArgOf, DeviceRow, DevicesState, Results } from "../../../desktop/host-interface.ts";
import { createBotModel, hasAvatar } from "../../../desktop/pages/settings/bot-model.ts";
import type { Made, PictureSource } from "../../../desktop/pages/settings/picture.ts";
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

function rig(state: DevicesState | undefined = devices(), bot = BOT) {
  const asked: Request[] = [];
  const calls = {
    answer: (_: Request): Outcome | Promise<Outcome> => "saved",
    made: (_: PictureSource): Made | Promise<Made> => ({ bytes: A }),
  };
  const model = createBotModel(bot, {
    set: async (request) => {
      asked.push(request);
      return calls.answer(request);
    },
    picture: async (source) => calls.made(source),
  });
  if (state) model.fill(state);
  const source: PictureSource = { size: 1, read: async () => A };
  return {
    model,
    asked,
    calls,
    source,
    state: () => model.get(),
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
  r.model.fill(noted({ name: "Elsewhere" }));
  assert.equal(r.state().name, "Den", "a later list does not take what is typed");

  const unread = rig(devices({ rows: [] }));
  assert.equal(unread.state().filled, false);
  assert.equal(unread.state().problem, undefined);
  unread.model.fill(devices());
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
