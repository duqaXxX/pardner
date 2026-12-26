/**
 * What the window tests of the notifications do not reach: a history that holds what is not the app's own, or an id shown
 * while it was read, and a press that names no button. The maker is the fake one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { requestNoteId } from "../../app/note-id.ts";
import { createNotifications } from "../../desktop/main/os/notifications.ts";
import { UPDATES_NOTICE } from "../../desktop/main/versions.ts";
import { fake, fakeNotifications, log, made } from "./window/notification.ts";

const ID = requestNoteId({ channel: "ab".repeat(32), thread: "cd".repeat(48) }, "ef".repeat(48));
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The notifications of an app of `persons`, seen as the first person sees them. */
function module(
  options: Omit<Parameters<typeof createNotifications>[0], "listed" | "open" | "press"> &
    Partial<Pick<Parameters<typeof createNotifications>[0], "open" | "press">>,
  persons = ["1"],
) {
  const made = createNotifications({
    listed: (person) => persons.includes(person),
    open: () => {},
    press: () => {},
    ...options,
  });
  return { ...made.view("1", () => undefined), view: made.view };
}

test("the history leaves what is not ours and closes the double of an id shown meanwhile", async () => {
  const pressed: unknown[] = [];
  const notifications = module({
    maker: fakeNotifications({ history: ["another-app", ID], held: true }),
    enabled: Promise.resolve(true),
    press: (...press) => pressed.push(press),
  });
  await turn();
  notifications.show({ id: ID, group: "g", title: "t", subtitle: "s", body: "b" });
  fake.release();
  assert.deepEqual(await notifications.delivered(), [ID]);
  const [shown, other, double] = made.slice(-3);
  assert.deepEqual(
    [shown, other, double].map((one) => [one?.id, one?.closed]),
    [
      [ID, false],
      ["another-app", false],
      [ID, true],
    ],
  );

  shown?.emit("action", { actionIndex: 2 });
  await turn();
  assert.deepEqual(pressed, [], "no button has that index");
});

test("with the switch off at start the history is read at the first show, once", async () => {
  const OLD = requestNoteId({ channel: "ab".repeat(32), thread: "cd".repeat(48) }, "01".repeat(48));
  const notifications = module({
    maker: fakeNotifications({ history: [OLD] }),
    enabled: Promise.resolve(false),
  });
  log.length = 0;
  notifications.remove([OLD]);
  assert.deepEqual(await notifications.delivered(), []);
  assert.deepEqual(log, [], "the module is not touched while the switch is off");

  notifications.show({ id: ID, group: "g", title: "t", subtitle: "s", body: "b" });
  notifications.show({ id: ID, group: "g", title: "t", subtitle: "s", body: "b" });
  // What a run that crashed left is held, so that an unpairing takes it away.
  assert.deepEqual((await notifications.delivered()).sort(), [OLD, ID].sort());
  assert.equal(log.filter((line) => line === "history").length, 1);
  assert.equal(log[0], "history", "read before anything of this run is on screen");
  log.length = 0;
  notifications.remove([OLD]);
  assert.equal(log[0], `remove ${OLD}`);
  assert.deepEqual(await notifications.delivered(), [ID]);
});

test("a history refused at the first show leaves the app's own delivered", async () => {
  const notifications = module({
    maker: fakeNotifications({ fails: true }),
    enabled: Promise.resolve(false),
  });
  notifications.show({ id: ID, group: "g", title: "t", subtitle: "s", body: "b" });
  assert.deepEqual(await notifications.delivered(), [ID]);
});

test("the notification of an update that a crashed run left is adopted, and shown again it replaces the old one", async () => {
  const notifications = module({
    maker: fakeNotifications({ history: ["another-app", UPDATES_NOTICE] }),
    enabled: Promise.resolve(true),
  });
  assert.deepEqual(await notifications.delivered(), [UPDATES_NOTICE]);
  const left = made.find((one) => one.id === UPDATES_NOTICE);
  notifications.show({ id: UPDATES_NOTICE, group: "updates", title: "t", subtitle: "", body: "b" });
  assert.equal(left?.closed, true, "the old one is closed, so that its end cannot remove the new");
  assert.deepEqual(await notifications.delivered(), [UPDATES_NOTICE]);
});

/** The notifications of two persons over one maker, and what their presses asked. */
function two(seed: Parameters<typeof fakeNotifications>[0] = {}) {
  const asked: unknown[][] = [];
  const names: (string | undefined)[] = [undefined, undefined];
  const module = createNotifications({
    maker: fakeNotifications(seed),
    enabled: Promise.resolve(true),
    listed: (person) => person === "1" || person === "2",
    open: (person, id) => asked.push(["open", person, id]),
    press: (person, id, button) => asked.push(["press", person, id, button]),
  });
  const from = made.length;
  return {
    asked,
    names,
    first: module.view("1", () => names[0]),
    second: module.view("2", () => names[1]),
    /** The objects made since the module was. */
    objects: () => made.slice(from),
  };
}
const NOTE = { id: ID, group: "g", title: "t", subtitle: "s", body: "b" };

test("one person's notifications are never listed or removed by the other's", async () => {
  const r = two();
  r.first.show(NOTE);
  r.second.show(NOTE);
  const [mine, theirs] = r.objects();
  assert.deepEqual([mine?.options.id, theirs?.options.id], [ID, `2:${ID}`]);
  assert.deepEqual([mine?.options.groupId, theirs?.options.groupId], ["g", "2:g"]);
  assert.equal(mine?.closed, false, "the other's same request replaces nothing of mine");
  await turn();
  assert.deepEqual(await r.first.delivered(), [ID]);
  assert.deepEqual(await r.second.delivered(), [ID]);
  r.second.remove([ID]);
  await turn();
  assert.equal(mine?.closed, false, "the other's removal leaves mine on screen");
  assert.equal(theirs?.closed, true);
  assert.deepEqual(await r.first.delivered(), [ID]);
  assert.deepEqual(await r.second.delivered(), []);
});

test("a press says whose notification it was, under the name their page gave it", async () => {
  const r = two();
  r.first.show(NOTE);
  r.second.show(NOTE);
  const [mine, theirs] = r.objects();
  theirs?.emit("action", { actionIndex: 0 });
  mine?.emit("click");
  await turn();
  assert.deepEqual(r.asked, [
    ["press", "2", ID, "first"],
    ["open", "1", ID],
  ]);
});

test("what an earlier run left is each person's own, and what is no one's of the app is taken away", async () => {
  log.length = 0;
  const r = two({ history: [ID, `2:${ID}`, `3:${ID}`, `2:${UPDATES_NOTICE}`, "another:app"] });
  assert.deepEqual(await r.first.delivered(), [ID]);
  assert.deepEqual(await r.second.delivered(), [ID, UPDATES_NOTICE]);
  assert.deepEqual(
    log.filter((line) => line.startsWith("remove")),
    [`remove 3:${ID}`],
  );
  const [, , gone, , other] = r.objects();
  assert.equal(gone?.closed, true);
  assert.equal(other?.closed, false);
});

test("with a name, a notification says whose it is first in its subtitle", () => {
  const r = two();
  r.names[1] = "Person 2";
  r.first.show(NOTE);
  r.second.show(NOTE);
  r.second.show({ ...NOTE, id: UPDATES_NOTICE, subtitle: "" });
  assert.deepEqual(
    r.objects().map((one) => one.options.subtitle),
    ["s", "Person 2 · s", "Person 2"],
  );
});
