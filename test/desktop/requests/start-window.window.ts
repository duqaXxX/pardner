/**
 * The message window in the app's windows (new thread window design, section 4; `desktop/main/windows.ts`, `composer-start.ts`):
 * what the composer's ask answers, the window's width, a Send from the window that sends the draft and closes the composer's window and
 * its own, and a Cancel that changes no draft. The flow has its unit tests in `test/desktop/composer/start-flow.test.ts`.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { pagesOfEveryKind } from "../window/pages.ts";
import { type Outcome, runScenario } from "../window/run.ts";

const ID = "ab".repeat(32);
const BOT = "cd".repeat(32);
const OPENED = { value: { is: "opened" } };
const STARTING = { value: { is: "starting" } };

let outcome: Outcome;
let live: Record<string, unknown>;

before(async () => {
  outcome = await runScenario({ name: "windows-start", options: { pages: pagesOfEveryKind() } });
  live = outcome.result as Record<string, unknown>;
});

test("the scenario ran to its end", () => {
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.equal((live as { error?: string }).error, undefined, JSON.stringify(outcome.result));
  assert.doesNotMatch(outcome.exit.stderr, /Uncaught|Object has been destroyed/);
});

test("the composer's ask opens the window at 720 points, and the same channel and bot raise it", () => {
  assert.deepEqual(live.first, OPENED);
  assert.equal(live.size, 720);
  assert.deepEqual(live.again, [STARTING, STARTING, STARTING]);
  assert.deepEqual(live.dropped, { count: 1, raised: 3 });
  assert.deepEqual(live.content, {
    value: { kind: "form", form: { is: "start", channel: ID, bot: BOT } },
  });
});

test("another form opens beside it, and another bot's ask takes its place", () => {
  assert.equal(live.beside, 2);
  assert.deepEqual(live.other, OPENED);
  assert.deepEqual(live.back, OPENED);
});

test("a Send from a page that is not the window is refused, and nothing is sent", () => {
  assert.match((live.outsider as { error: string }).error, /refused: start:send/);
  assert.equal(live.nothingSent, "fix the build");
});

test("Cancel changes no draft, and the next ask opens a window again", () => {
  assert.deepEqual(live.cancelled, { text: "fix the build", label: BOT });
  assert.deepEqual(live.reopened, OPENED);
});

test("Send holds the draft and sends it, and the composer's window and the window itself end", () => {
  assert.deepEqual(live.after, { entries: [["fix the build", BOT]] });
});

test("a draft whose label is gone is not sent: the window stays with the answer", () => {
  assert.deepEqual(live.noMention, { value: { is: "no-mention" } });
  assert.equal(live.stays, true);
});
