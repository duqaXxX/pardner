/** The application menu on a real app (P10 design 4.9, section 5); its items one by one are `app-menu.test.ts`'s. */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario } from "./run.ts";

let outcome: Outcome;
let live: Record<string, unknown>;

before(async () => {
  outcome = await runScenario({ name: "app-menu", options: { pages: pagesOfEveryKind() } });
  live = outcome.result as typeof live;
});

test("the scenario ran to its end", () => {
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.equal(live.error, undefined, JSON.stringify(outcome.result));
});

test("the app's own menu stands in place of Electron's default one", () => {
  assert.deepEqual(live.menus, ["Pardner", "File", "Edit", "View", "Window"]);
});

test("Settings and Devices follow the pairing, New Channel the panel's state too", () => {
  assert.deepEqual(live.unpaired, { on: [false, false, false], marks: [true, false, false] });
  assert.deepEqual(live.paired, [true, true, false]);
  assert.deepEqual(live.listed, [true, true, true]);
  assert.deepEqual(live.removed, [false, false, false]);
  // The end of the pairing took the windows, and a press of an item that is off makes none again.
  assert.deepEqual(live.after, { settings: 0, form: 0 });
});

test("New Channel opens the form, and raises the one that is open", () => {
  assert.deepEqual(live.formContent, { kind: "form", form: { is: "create" } });
  assert.equal(live.forms, 1);
});

test("Devices opens Settings on its pane, and Settings brings the open window to General", () => {
  assert.deepEqual(live.devices, { kind: "settings", pane: "Devices" });
  assert.deepEqual(live.general, { kind: "settings", pane: "General" });
});

test("the Appearance mark follows the stored setting, written by the menu or by Settings", () => {
  assert.equal(live.started, "system", "the default follows the Mac");
  assert.deepEqual(live.dark, [false, false, true]);
  assert.deepEqual(live.light, [false, true, false]);
  // The scenario waited for the page to be in the dark scheme after Dark, the light one after Light, and the Mac's after System.
});

test("Undo and Redo move a native field's history, and are told to the window in front alone", () => {
  assert.equal(live.typed, "typed");
  assert.deepEqual(live.edits, { main: ["undo", "redo"], composer: [] });
  assert.deepEqual(live.sent, ["undo:", "redo:"]);
});

test("Find… tells the main window alone, with another window in front, and brings it forward", () => {
  assert.deepEqual(live.findFromFront, {
    heard: { main: 2, composer: 0 },
    to: [true, true],
    minimized: false,
  });
});

test("Find… with the main window closed shows it and tells no page", () => {
  assert.deepEqual(live.findWithMainClosed, { shown: true, told: 0 });
});

test("the Window menu lists the main window alone", () => {
  assert.deepEqual(live.excluded, {
    main: false,
    "menu-panel": true,
    settings: true,
    form: true,
    composer: true,
    reply: true,
    table: true,
    issue: true,
    file: true,
  });
});
