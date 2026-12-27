/**
 * The menu bar item, its panel and the app's life with no window (P10 design 4.1, 4.7 and the
 * window tests of its section 5), what only real windows show. Where the panel opens and what an
 * image is named have their tests in `menu-bar-look.test.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario, startScenario } from "./run.ts";

let outcome: Outcome;
let live: Record<string, Record<string, unknown>>;

before(async () => {
  outcome = await runScenario({ name: "menu-bar", options: { pages: pagesOfEveryKind() } });
  live = outcome.result as typeof live;
});

test("the scenario ran to its end", () => {
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.equal((live as { error?: unknown }).error, undefined, JSON.stringify(outcome.result));
  assert.doesNotMatch(outcome.exit.stderr, /Uncaught|Object has been destroyed/);
});

test("the panel is made at the start, hidden, a window of 290 by 480 that is not moved or sized", () => {
  assert.deepEqual(live.start, {
    made: 1,
    same: true,
    visible: false,
    size: [290, 480],
    resizable: false,
    movable: false,
    items: 1,
    oneByOne: true,
    theme: "system",
    // Until the first `panel:state` the face is offline.
    image: "offlineTemplate",
    title: "",
  });
});

test("a run that shows its windows does not show the panel, and never throttles its page", () => {
  assert.deepEqual(live.unhidden, { visible: false, throttling: false });
});

test("Electron loads each image at 1x and 2x: templates in black, a dot and an arc in their own colour", () => {
  const image = (width: number, template: boolean, colours: string[]) => ({
    size: [width, 18],
    scales: [1, 2],
    template,
    colours,
  });
  assert.deepEqual(live.images, {
    // Dimmed: no pixel of it is opaque.
    offlineTemplate: image(18, true, []),
    idleTemplate: image(18, true, ["000000"]),
    "running-light": image(28, false, ["000000", "e8a33d"]),
    "running-dark": image(28, false, ["e9b04f", "ffffff"]),
    "waiting-light": image(28, false, ["000000", "a9321f"]),
    "waiting-dark": image(28, false, ["ee8b7a", "ffffff"]),
    ...Object.fromEntries(
      Array.from({ length: 8 }, (_, frame) => [
        [`working-light-${frame}`, image(28, false, ["000000", "e8a33d"])],
        [`working-dark-${frame}`, image(28, false, ["e9b04f", "ffffff"])],
      ]).flat(),
    ),
  });
});

test("the panel's state is the item's face and count, in the Mac's appearance", () => {
  assert.deepEqual(live.faces, [
    { image: "waiting-light", title: "3" },
    { image: "running-light", title: "" },
    { image: "idleTemplate", title: "" },
  ]);
  assert.deepEqual(live.dark, { image: "waiting-dark", title: "3" });
});

test("the Mac's appearance is read at every draw, also one the app was not told of", () => {
  assert.deepEqual(live.unsaid, { before: "waiting-dark", after: "waiting-light" });
});

test("the app's item turns while a session works, and stands at its first frame for a lock, a sleep and Reduce Motion", () => {
  assert.deepEqual(live.turns, {
    locked: "working-light-0",
    asleep: "working-light-0",
    reducedMotion: "working-light-0",
  });
});

test("a real key in a page of the app sets the arc turning after a lock, and a script's does not", () => {
  // The scenario also waits for the turn after the real key: with none, it fails on that wait.
  assert.deepEqual(live.keys, ["rawKeyDown", "keyUp"]);
});

test("the item's appearance is the Mac's under a forced theme, and its change and the Mac's sleep are listened to", () => {
  assert.deepEqual(live.system, {
    same: true,
    heard: ["AppleInterfaceThemeChangedNotification", "changed"],
    slept: ["suspended", "resumed"],
  });
});

test("a click opens the panel under the icon; a second, a blur and its close hide it", () => {
  const toggles = live.toggles as Record<string, unknown>;
  const { place, ...rest } = toggles;
  const { at, expected } = place as { at: number[]; expected: number[] };
  assert.deepEqual(at, expected);
  assert.deepEqual(rest, {
    opened: true,
    clickedAgain: false,
    blurred: false,
    closed: { destroyed: false, visible: false },
    pageClosed: { destroyed: false, visible: false },
    fitted: { size: [290, 300], top: true },
  });
});

test("no Settings opens before a pairing is read", () => {
  assert.equal(live.beforePairing as unknown, 1, "the main window alone");
  assert.equal(live.beforeAnyPhase as unknown, 1, "none before the link's first phase");
});

test("a press in the panel that opens a window hides it", () => {
  assert.deepEqual(live.presses, { byShowMain: false, bySettings: false });
});

test("the setting destroys the item and keeps the panel, and brings the item back as it stands", () => {
  assert.deepEqual(live.off, { destroyed: true, panel: { destroyed: false, visible: false } });
  assert.deepEqual(live.on, { items: 2, theme: "dark", image: "waiting-light", title: "2" });
  assert.equal(live.lightAgain as unknown, "light");
});

test("a panel whose process is gone is loaded again", () => {
  assert.deepEqual(live.afterCrash, { image: "running-light", title: "" });
});

test("closing the main window keeps the app; the Dock and a second launch show it", () => {
  assert.deepEqual(live.life, {
    activate: true,
    second: true,
    // A main window on screen is left alone by the Dock, a minimised one is restored.
    onScreen: [],
    minimised: ["restore", "focus"],
  });
  assert.deepEqual(live.noWindow, { windows: 0, quitAsked: false });
});

test("leaving the paired screen shows a closed main window, and a starting link shows none", () => {
  assert.deepEqual(live.leaving, {
    starting: 0,
    paired: 0,
    left: 1,
    notFromPaired: 0,
    faulted: 1,
    sheet: true,
    kept: { windows: 1, done: [] },
  });
});

test("a click on the icon with the panel's window destroyed does nothing", () => {
  assert.equal(live.clickAfterPanel as unknown, "returned");
});

test("once a quit is asked nothing shows the main window again", () => {
  assert.equal(live.quitting as unknown, 0);
});

test("a quit ends the app, the panel with it", async () => {
  const run = await runScenario({ name: "nothing", limitMs: 90_000 });
  assert.equal(run.exit.timedOut, false, "the panel's close refused the quit");
  assert.equal(run.exit.code, 0, JSON.stringify(run.result));
});

test("a start with the item off makes none and the panel all the same, in the stored theme", async () => {
  const userData = join(tempDirSync("pardner-test-no-item-"), "data");
  mkdirSync(userData);
  writeFileSync(join(userData, "prefs.json"), '{"menuBarItem":false,"appearance":"Dark"}\n');
  const run = await runScenario({
    name: "menu-bar-off",
    userData,
    options: { pages: pagesOfEveryKind() },
  });
  assert.equal(run.exit.code, 0, JSON.stringify(run.result));
  assert.deepEqual(run.result, { items: 0, panel: "app://menu-panel/", theme: "dark" });
});

test("a panel page that fails to load is logged, at its making and when it is loaded again", async () => {
  const run = await runScenario({
    name: "menu-bar-broken",
    options: { pages: pagesOfEveryKind() },
  });
  assert.equal(run.exit.code, 0, JSON.stringify(run.result));
  const { kept, said } = run.result as { kept: boolean; said: string[] };
  assert.equal(kept, true, "the window is kept");
  assert.equal(said.length, 2);
  for (const line of said) assert.match(line, /^pardner: the menu bar panel did not load: .+/);
});

test("a real second launch shows a closed main window", async () => {
  const first = startScenario({ name: "menu-bar-second", limitMs: 180_000 });
  const ready = join(first.userData, "hold-ready");
  const deadline = Date.now() + 120_000;
  while (!existsSync(ready) && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(existsSync(ready), "the first instance closed its window");
  const second = await runScenario({ name: "nothing", userData: first.userData, limitMs: 180_000 });
  assert.match(JSON.stringify(second.result), /another instance holds it/);
  const held = await first.done;
  assert.deepEqual(held.result, { before: false, after: true });
});

test("the arc turns once a second on one timer, only while it can be seen to", async () => {
  const run = await runScenario({ name: "menu-bar-turn", options: { pages: pagesOfEveryKind() } });
  assert.equal(run.exit.code, 0, JSON.stringify(run.result));
  const light = (frame: number) => `working-light-${frame}`;
  // After two eighths of a turn, whatever the frame: stopped at the first one with no image more, then turning again from it.
  const stopped = { image: light(0), next: Array(3).fill(`0 ${light(0)}`) };
  const condition = { ...stopped, ended: light(0), turns: `1 ${light(1)}` };
  assert.deepEqual(run.result, {
    before: { image: "offlineTemplate", next: "0 offlineTemplate" },
    start: {
      image: light(0),
      turn: [1, 2, 3, 4, 5, 6, 7, 0, 1].map((frame) => `1 ${light(frame)}`),
    },
    again: { image: light(1), next: `1 ${light(2)}` },
    dark: { image: "working-dark-2", next: "1 working-dark-3" },
    conditions: {
      locked: condition,
      typed: condition,
      asleep: condition,
      reducedMotion: condition,
      // The other face's own image in place of the first frame.
      otherFace: {
        ...condition,
        image: "waiting-light",
        next: Array(3).fill("0 waiting-light"),
      },
    },
    unsaid: [`1 ${light(0)}`, `0 ${light(0)}`, `0 ${light(0)}`],
    gone: { destroyed: true, drawn: 0 },
    back: { image: light(0), next: `1 ${light(1)}` },
    quitting: stopped,
    after: stopped,
  });
});
