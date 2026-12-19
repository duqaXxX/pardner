/**
 * The composer's windows (P7 plan 5.5 and 5.6; `desktop/main/windows.ts`, `composer-drafts.ts`, `composer-setup.ts`), what only a real
 * window shows: one window for each place, its position over the main window, the stub that follows it, the close at a send, a set-up
 * window that is destroyed, and a pick with a place. The logic has its unit tests in `test/desktop/composer/`.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario } from "./run.ts";

const ID = "ab".repeat(32);
const CHANNEL = { channel: ID };

let outcome: Outcome;
let live: Record<string, unknown>;

before(async () => {
  outcome = await runScenario({
    name: "composer-windows",
    options: { pages: pagesOfEveryKind() },
    params: { folder: tempDirSync("pardner-test-composer-pick-") },
  });
  live = outcome.result as Record<string, unknown>;
});

test("the scenario ran to its end", () => {
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.equal((live as { error?: string }).error, undefined, JSON.stringify(outcome.result));
  assert.doesNotMatch(outcome.exit.stderr, /Uncaught|Object has been destroyed/);
});

test("a window is placed over the main window's centre, and is the composer's share of its size", () => {
  const { dx, dy } = live.placed as { dx: number; dy: number };
  // The frame's centre is the main frame's: a pixel of rounding is all the platform leaves.
  assert.ok(Math.abs(dx) <= 1, `off by ${dx} across`);
  assert.ok(Math.abs(dy) <= 1, `off by ${dy} down`);
  assert.deepEqual(live.size, [Math.round(1440 * 0.6), Math.round(900 * 0.6)]);
});

test("a window that opens tells the pages that show its place, whose draft said none was open before", () => {
  assert.equal(live.before, false);
  assert.deepEqual(live.told, { place: CHANNEL, window: true });
});

test("a second ask of a place raises its window and keeps nothing: no window more, no content put back", () => {
  assert.deepEqual(live.taken, {
    value: { kind: "composer", channel: ID, panel: false },
  });
  assert.deepEqual(live.again, { count: 1, raised: 1, content: { value: null } });
  assert.equal(live.places, 2, "another place has a window of its own");
});

test("a main window opened while a window is open is told so, for that place alone", () => {
  assert.equal(live.reopened, true);
  assert.equal(live.otherPlace, false);
});

test("the stub ends when the window is destroyed", () => {
  assert.deepEqual(live.ended, { place: CHANNEL, window: false });
});

test("a send closes its place's window at the call", () => {
  assert.equal(live.sent, "sent");
});

test("a set-up window that is destroyed puts the held message back, and started had taken it out", () => {
  assert.deepEqual(live.asked, { value: { is: "opened" } });
  assert.deepEqual(live.held, { text: "", held: true });
  assert.deepEqual(live.back, { text: "to the new bot", label: "cd".repeat(32) });
});

test("a pick with a place answers each file, a refusal for each one that fails, and a settings window is refused it", () => {
  assert.deepEqual(live.picked, [
    ["attached", "a.txt"],
    ["refused", "dir"],
    ["refused", "missing.txt"],
  ]);
  assert.match((live.refused as { error: string }).error, /refused: dialog:open \(not allowed\)/);
});
