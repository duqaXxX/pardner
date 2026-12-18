/**
 * The app's one form window (P6, unit U0; `desktop/main/windows.ts`): a form asked
 * while one is open raises it and is dropped, but for a set-up of the channel whose settings are open,
 * which takes their place whoever asks; what `window:open` answers a set-up; and what the main and composer
 * windows hear of one, its closing included.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { pagesOfEveryKind } from "../window/pages.ts";
import { type Outcome, runScenario } from "../window/run.ts";

const ID = "ab".repeat(32);
const BOT = "cd".repeat(32);
const setUp = { channel: ID, bot: BOT };
const OPENED = { value: { is: "opened" } };
const SETTING_UP = { value: { is: "setting-up" } };
const BUSY = { value: { is: "busy" } };
const NOTHING = {};

let outcome: Outcome;
let live: Record<string, unknown>;

before(async () => {
  outcome = await runScenario({ name: "windows-form", options: { pages: pagesOfEveryKind() } });
  live = outcome.result as Record<string, unknown>;
});

test("the scenario ran to its end, and quit with a set-up still open", () => {
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.equal((live as { error?: string }).error, undefined, JSON.stringify(outcome.result));
  assert.doesNotMatch(outcome.exit.stderr, /Uncaught|Object has been destroyed/);
});

test("a first set-up opens one window, and asked again while it loads says it is being set up", () => {
  assert.deepEqual(live.both, [OPENED, SETTING_UP]);
  assert.equal(live.opened, 1);
});

test("a set-up's window is 720 wide and keeps it as it fits its page", () => {
  assert.deepEqual(live.sized, [720, 310]);
});

test("a form asked while one is open raises it and is dropped, with what a set-up is answered", () => {
  assert.deepEqual(live.again, [SETTING_UP, SETTING_UP, BUSY, BUSY, NOTHING, NOTHING, NOTHING]);
  assert.deepEqual(live.dropped, { count: 1, raised: 7 });
  assert.deepEqual(live.content, [
    { value: { kind: "form", form: { is: "setup", ...setUp, mode: "first" } } },
    { value: null },
  ]);
});

test("a set-up opened from the channel's settings is being set up to a mention of its bot", () => {
  assert.deepEqual(live.fromSettings, SETTING_UP);
});

test("a change of a set-up, or another form, is only busy to a set-up", () => {
  assert.deepEqual(live.changing, BUSY);
  assert.deepEqual(live.created, NOTHING);
  assert.deepEqual(live.busy, BUSY);
});

test("the main and composer windows hear each step with the set-up's channel and bot, and its closing", () => {
  const steps = ["started", "done"].map((step) => ({ ...setUp, step }));
  assert.deepEqual(live.steps, [steps, steps]);
  const closed = { ...setUp, step: "closed" };
  assert.deepEqual(live.closed, [closed, closed], "a window that was destroyed");
  assert.deepEqual(live.closedByPage, closed, "a window its page closed");
});

test("only the settings form of the channel is replaced by its set-up", () => {
  assert.deepEqual(live.otherSetUp, BUSY);
  assert.match(
    (live.otherChannel as { error: string }).error,
    /refused: window:open \(not allowed\)/,
  );
  assert.match((live.otherForm as { error: string }).error, /refused: window:open \(not allowed\)/);
  assert.equal(live.kept, true);
  assert.deepEqual(live.replaced, {
    value: { kind: "form", form: { is: "setup", ...setUp, mode: "change" } },
  });
  assert.deepEqual(live.tracked, [BUSY, 1], "the set-up is the one form window now");
  // The four of the first set-up and the change, and the closing of the one opened from the settings; the settings form's own closing adds none.
  assert.equal(live.silent, 5, "a settings form that closes tells nothing");
  assert.deepEqual(live.answer, OPENED, "a composer's ask replaces them too");
});

test("the message window opens beside another form, 720 wide, is raised for its own channel and bot and replaced for another", () => {
  assert.deepEqual(live.beside, OPENED);
  assert.equal(live.messageWidth, 720);
  assert.deepEqual(live.sameAgain, BUSY);
  assert.deepEqual(live.other, OPENED);
  assert.deepEqual(live.messages, { count: 2, setupKept: true });
  assert.deepEqual(
    live.replacedLoading,
    [OPENED, OPENED],
    "one replaced while it loads is no error",
  );
});

test("a settings form that is the only window is replaced without ending the app", () => {
  assert.equal(live.left, 1);
});
