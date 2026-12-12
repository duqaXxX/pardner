/**
 * What the window tests of the notifications do not reach: a history that holds what is not the app's own, or an id shown
 * while it was read, and a press that names no button. The maker is the fake one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createNotifications } from "../../desktop/main/os/notifications.ts";
import { UPDATES_NOTICE } from "../../desktop/main/versions.ts";
import { requestNoteId } from "../../desktop/note-id.ts";
import { fake, fakeNotifications, log, made } from "./window/notification.ts";

const ID = requestNoteId({ channel: "ab".repeat(32), thread: "cd".repeat(48) }, "ef".repeat(48));
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

test("the history leaves what is not ours and closes the double of an id shown meanwhile", async () => {
  const pressed: unknown[] = [];
  const notifications = createNotifications({
    maker: fakeNotifications({ history: ["another-app", ID], held: true }),
    enabled: Promise.resolve(true),
    open: () => {},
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
  const notifications = createNotifications({
    maker: fakeNotifications({ history: [OLD] }),
    enabled: Promise.resolve(false),
    open: () => {},
    press: () => {},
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
  const notifications = createNotifications({
    maker: fakeNotifications({ fails: true }),
    enabled: Promise.resolve(false),
    open: () => {},
    press: () => {},
  });
  notifications.show({ id: ID, group: "g", title: "t", subtitle: "s", body: "b" });
  assert.deepEqual(await notifications.delivered(), [ID]);
});

test("the notification of an update that a crashed run left is adopted, and shown again it replaces the old one", async () => {
  const notifications = createNotifications({
    maker: fakeNotifications({ history: ["another-app", UPDATES_NOTICE] }),
    enabled: Promise.resolve(true),
    open: () => {},
    press: () => {},
  });
  assert.deepEqual(await notifications.delivered(), [UPDATES_NOTICE]);
  const left = made.find((one) => one.id === UPDATES_NOTICE);
  notifications.show({ id: UPDATES_NOTICE, group: "updates", title: "t", subtitle: "", body: "b" });
  assert.equal(left?.closed, true, "the old one is closed, so that its end cannot remove the new");
  assert.deepEqual(await notifications.delivered(), [UPDATES_NOTICE]);
});
