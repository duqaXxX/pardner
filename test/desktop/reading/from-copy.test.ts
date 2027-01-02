/**
 * What the screens draw of a thread from the copy alone (local copy design 7 and 11): a step with its title and no state, the time of
 * the last reply from the record's last change of a step, and the words with no connection. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { detailsAway, type Presence } from "../../../app/pages/shared/presence.ts";
import { readMessage } from "../../../app/pages/shared/reading/message.ts";
import { lastTime } from "../../../app/pages/shared/reading/naming.ts";
import { setOwn, takeViews } from "../../../app/pages/shared/reading/reading.ts";
import { lineState, openLines } from "../../../app/pages/shared/reading/thread.ts";
import { lineStateWords } from "../../../app/pages/shared/rows/line.ts";
import { ALICE, BOT, Session, START } from "../rows/session.ts";
import { hexOf, LIGHTS, messageView } from "./fixtures.ts";
import { lines } from "./parity/scenarios.ts";

/** A step of the prompt's turn that started as `status`, drawn from the copy alone. */
const copied = (s: Session, status: string) => s.line("Run the tests", { status }, { alone: true });

/** Tells the view at `position` again, with `change` in place of what it held and with no mark of the copy. */
function again(s: Session, position: number, change: object = {}): void {
  const held = s.views.find((view) => view.position === position);
  assert.ok(held, "the view");
  const { alone, stepped, ...view } = held;
  s.state = takeViews(s.state, [{ ...view, ...change }]);
}

test("a step drawn from the copy alone has no state, whatever it started as, until it is told again", () => {
  for (const [status, live] of [
    ["in_progress", "running"],
    ["pending", "waiting"],
  ] as const) {
    const s = new Session();
    const [, at] = copied(s, status);
    const [line] = lines(s.thread);
    assert.ok(line, status);
    assert.equal(line.fields.title, "Run the tests");
    assert.deepEqual(lineState(s.thread, line), { is: "written" }, status);
    assert.equal(lineStateWords(line, lineState(s.thread, line), START), undefined, status);
    assert.deepEqual(openLines(s.thread), [], status);

    again(s, at);
    const [told] = lines(s.thread);
    assert.ok(told, status);
    assert.equal(told.alone, undefined, status);
    assert.equal(lineState(s.thread, told).is, live, status);
    assert.equal(lines(s.thread).length, 1, "the line in its own place");
  }
});

test("a step from the copy alone of a removed bot does not read as interrupted", () => {
  const s = new Session();
  copied(s, "in_progress");
  const bot = hexOf(BOT, 32);
  s.state = setOwn(s.state, new Set([hexOf(ALICE, 32)]), new Set([bot]), new Set([bot]));
  const [line] = lines(s.thread);
  assert.ok(line);
  assert.deepEqual(lineState(s.thread, line), { is: "written" });
});

test("the time of the last reply is the later of the thread's and the bot's last change of a step", () => {
  const s = new Session();
  const [, first] = s.prompt;
  const later = START + 100_000;

  again(s, first, { stepped: later });
  assert.equal(s.thread.lastReply, later, "with no reply held");

  const replied = START + s.position * 1000;
  s.answer("Done.");
  assert.equal(s.thread.lastReply, later, "a change later than the reply");
  assert.equal(lastTime(s.thread), later);

  again(s, first, { stepped: START + 1 });
  assert.equal(s.thread.lastReply, replied, "a reply later than the change");

  again(s, first);
  assert.equal(s.thread.lastReply, replied, "a thread told whole says none");
});

test("a view says a step is the copy's alone, or when a step last changed, only in the form the link writes", () => {
  const read = (change: object) => readMessage({ ...messageView({}), ...change });
  assert.equal(read({ alone: true })?.alone, true);
  for (const alone of [false, 1, "true", undefined])
    assert.equal(read({ alone })?.alone, undefined, String(alone));
  assert.equal(read({ stepped: START })?.stepped, START);
  // A record with no change of a step holds 0, which is no time.
  for (const stepped of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "5", undefined])
    assert.equal(read({ stepped })?.stepped, undefined, String(stepped));
});

test("a thread says that the details of its steps are on the relay with a step from the copy alone and no connection", () => {
  const s = new Session();
  const away = (light: Presence["light"]) => detailsAway(s.thread, { light });
  const call = s.call("Bash(ls)", { status: "in_progress" });
  for (const light of LIGHTS) assert.equal(away(light), false, `no step from the copy, ${light}`);

  const [, at] = copied(s, "complete");
  assert.equal(away("connected"), false, "connected: they are being asked");
  for (const light of LIGHTS) assert.equal(away(light), true, light);

  again(s, at);
  assert.equal(lines(s.thread).length, 2);
  assert.ok(call);
  for (const light of LIGHTS) assert.equal(away(light), false, `told again, ${light}`);
});
