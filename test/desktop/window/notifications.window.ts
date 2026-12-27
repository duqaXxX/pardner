/**
 * The notifications in the main process (P10 design 4.4 to 4.6 and the window tests of its section 5), in the running app
 * with a fake maker: nothing reaches macOS. The words of a notification and when one is raised have their tests in
 * `menu-panel/`.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario } from "./run.ts";

const ADOPTED = `${"ab".repeat(32)}/${"cd".repeat(48)}/${"ee".repeat(48)}`;

let outcome: Outcome;
// biome-ignore lint/suspicious/noExplicitAny: what the scenario returned
let got: any;

before(async () => {
  outcome = await runScenario({
    name: "notifications",
    options: { pages: pagesOfEveryKind() },
    params: {
      adopted: ADOPTED,
      notifications: { history: [ADOPTED, "not-ours"], held: true },
    },
  });
  got = outcome.result;
});

test("the scenario ran to its end", () => {
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.equal(got.error, undefined, JSON.stringify(outcome.result));
  assert.doesNotMatch(outcome.exit.stderr, /Uncaught|Object has been destroyed/);
});

test("the delivered ids are answered once the history asked at the start has", () => {
  assert.equal(got.start.held, null, "not before the history");
  assert.deepEqual(got.start.delivered, [ADOPTED], "an id that is no notification's is not held");
  assert.equal(got.start.log.filter((line: string) => line === "history").length, 1);
});

test("what macOS allows is undecided, then what the last delivery met", () => {
  assert.deepEqual(got.asked, ["undecided", "allowed", "refused", "allowed"]);
  assert.equal(got.failedGone, false, "a refused one is not delivered");
});

test("a notification carries its words, and the buttons of its kind", () => {
  const buttons = (words: string[]) => words.map((text) => ({ type: "button", text }));
  const [permission, shell, hold, none] = got.given;
  assert.deepEqual(permission, {
    id: `${got.ids.channel}/${got.ids.thread}/${"01".repeat(48)}`,
    groupId: `${got.ids.channel}/${got.ids.thread}`,
    title: "fix the build",
    subtitle: "Allow? · build · #alpha",
    body: "Bash ls",
    actions: buttons(["Allow", "Deny"]),
  });
  assert.deepEqual(shell.actions, buttons(["Run", "Don’t run"]));
  assert.deepEqual(hold.actions, buttons(["Send anyway", "Don’t send"]));
  assert.equal("actions" in none, false);
});

test("an id shown again closes the old object before the new one is shown", () => {
  const { first, second, log } = got.replaced;
  assert.deepEqual(log, [`show ${first}`, `close ${first}`, `show ${second}`]);
});

test("a dismissed notification's object is closed, and the same id raised again stays", () => {
  assert.equal(got.again.closed, true);
  assert.equal(got.again.kept, false, "no longer delivered");
  assert.equal(got.again.newClosed, false);
});

test("a removal asked before `show` waits for it", () => {
  const { waiting, log, number } = got.early;
  assert.deepEqual(waiting.log, [], "nothing is removed while the add is in flight");
  assert.equal(waiting.listed, false);
  assert.deepEqual(log, [`remove ${idOf(22)}`, `close ${number}`]);
});

test("the wait ends at a close of the object: the same id raised again is shown and kept", () => {
  const [dropped, kept] = got.ended.numbers;
  assert.deepEqual(got.ended.log, [`close ${dropped}`, `show ${kept}`]);
  assert.equal(got.ended.listed, true);
});

test("a removal asked before a `failed` is made then", () => {
  assert.deepEqual(got.early2.log, [`remove ${idOf(24)}`, `close ${got.early2.number}`]);
});

test("a removal takes the notifications by id and closes the objects held", () => {
  assert.deepEqual(got.plain.log, [`remove ${idOf(25)} ${idOf(26)}`, `close ${got.plain.number}`]);
});

const idOf = (n: number) =>
  `${"ab".repeat(32)}/${"cd".repeat(48)}/${n.toString(16).padStart(2, "0").repeat(48)}`;
const target = () => ({ kind: "main", channel: got.ids.channel, thread: got.ids.thread });

test("a press on the body activates the app and opens the thread", () => {
  for (const press of [got.body, got.done, got.checks])
    assert.deepEqual(press, { pressed: [], opened: [target()], activated: 1 });
  assert.deepEqual(got.bodyClosed, { closed: true, kept: false });
});

/** A button that opened the app: nothing reached the panel. */
const gated = () => ({ pressed: [], opened: [target()], activated: 1, closed: true });

test("with the lock not known or locked a button opens the app, and nothing is sent", () => {
  assert.deepEqual(got.presses.unknown, gated());
  assert.deepEqual(got.presses.scripted, gated(), "a script's DOM events are no sign");
  assert.deepEqual(got.presses.locked, gated());
  assert.deepEqual(got.presses.moved, gated(), "a mouse move is no sign");
});

test("after a key, a click or an unlock a button goes to the panel, and nothing comes forward", () => {
  assert.deepEqual(got.types, ["rawKeyDown", "mouseDown"]);
  for (const [name, button] of [
    ["keyed", "first"],
    ["clickedIn", "second"],
    ["unlocked", "first"],
  ] as const) {
    const press = got.presses[name];
    assert.equal(press.activated, 0, name);
    assert.deepEqual(press.opened, [], name);
    assert.deepEqual(
      press.pressed.map((p: { button: string }) => p.button),
      [button],
      name,
    );
    assert.equal(press.closed, true, `${name}: the notification is removed`);
  }
});

test("a button with the link not connected opens the app", () => {
  assert.deepEqual(got.presses.offline, gated());
});

test("a button of a notification the history held goes to the panel like any other", () => {
  assert.equal(got.old.activated, 0);
  assert.deepEqual(got.old.opened, []);
  assert.deepEqual(got.old.pressed, [{ id: ADOPTED, button: "second" }]);
  assert.deepEqual(got.other.adopted, [false], "what is not ours is left where it is");
});

test("with notifications off the module is not touched until a first raise, which reads the history", async () => {
  const userData = join(tempDirSync("pardner-test-quiet-"), "data");
  mkdirSync(userData);
  writeFileSync(join(userData, "prefs.json"), '{"notifications":false}\n');
  const run = await runScenario({
    name: "notifications-off",
    userData,
    options: { pages: pagesOfEveryKind() },
  });
  assert.equal(run.exit.code, 0, JSON.stringify(run.result));
  const { before, first, after } = run.result as Record<string, { log: string[]; ids?: string[] }>;
  assert.deepEqual(before, { log: [], ids: [] });
  assert.deepEqual(first?.log, ["history", "show 1"]);
  assert.deepEqual(after?.log, ["history", "show 1", `remove ${idOf(1)}`, "close 1"]);
});

test("a history that is refused leaves nothing delivered and the app running", async () => {
  const run = await runScenario({
    name: "notifications-failed",
    options: { pages: pagesOfEveryKind() },
    params: { notifications: { fails: true } },
  });
  assert.equal(run.exit.code, 0, JSON.stringify(run.result));
  assert.deepEqual(run.result, { log: ["history", "show 1"], ids: [idOf(1)] });
});
