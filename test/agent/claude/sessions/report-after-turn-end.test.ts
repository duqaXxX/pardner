/**
 * A background subagent that ends while a turn runs. Claude Code either folds its
 * notification into that turn, and replays the envelope as a user record that names the run, or
 * opens a turn of its own once the turn has ended, with no such record. Recorded on 2026-10-15
 * with `@anthropic-ai/claude-agent-sdk` 0.3.300 and Claude Code 2.1.300, Haiku 5.5, the daemon's
 * options (`replay-user-messages` included), then scrubbed:
 *
 * - `task-end-in-turn-folded`: the subagent ends during a foreground command, the envelope is
 *   replayed (with its `runId`) before the turn's result, and no turn follows.
 * - `task-end-in-turn-unfolded`: the subagent ends while the final answer is written; the turn's
 *   result has no origin, no envelope is replayed, and a turn opened from idle (origin
 *   `task-notification`, the same `runId`) reports it.
 *
 * A Monitor that ends while a turn runs, recorded on 2026-10-20 with SDK 0.3.303,
 * Claude Code 2.1.303, Haiku, the same options, beside two background shells that outlive the
 * turn:
 *
 * - `monitor-expired-in-turn`: the Monitor reaches its deadline during a foreground command; the
 *   turn takes the expiry as a line with no run, and each shell is reported by a turn of its own.
 * - `monitor-ended-in-turn`: the Monitor's command exits; the turn takes its lines and then its
 *   notification, which names the run.
 *
 * One turn-end message per stretch between two owner messages, under the last reply.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { INJECTED_TURN_WAIT } from "../../../../src/core/sessions/constants.ts";
import {
  type Harness,
  isResult,
  memoryHarnessFor,
  recordOf,
  sdkMessages,
} from "../../../support/sessions.ts";
import { logged, replyCount, turnEnds } from "./helpers.ts";

/** The owner's turn, then what follows it. */
function cut(name: string) {
  const items = sdkMessages(name);
  const first = items.findIndex(isResult);
  return { turn: items.slice(0, first + 1), after: items.slice(first + 1) };
}

/** The turn-end message is on the thread's last message and on no other. */
function assertOneAtTheEnd(h: Harness): void {
  const shown = turnEnds(h);
  assert.deepEqual(
    shown,
    shown.map((_, index) => index === shown.length - 1),
    `one turn-end message, under the last message: ${JSON.stringify(shown)}`,
  );
}

/** No message shows a turn-end message. */
function assertNone(h: Harness, why: string): void {
  assert.ok(
    turnEnds(h).every((shown) => !shown),
    why,
  );
}

async function settled(h: Harness): Promise<void> {
  await h.idle();
  await h.sleep(3);
}

test("the unfolded recording is the one the tests expect", () => {
  const { turn, after } = cut("task-end-in-turn-unfolded");
  const users = [...turn, ...after].flatMap((item) =>
    "record" in item && item.record.type === "user" && item.record.origin !== undefined
      ? [item.record]
      : [],
  );
  assert.deepEqual(users, [], "no envelope is replayed, in the turn or after it");
  const ended = turn.some(
    (item) => "record" in item && item.record.subtype === "task_notification",
  );
  assert.ok(ended, "the task ends inside the owner's turn");
});

test("a task that ends in a turn and is reported in a turn after it: one reply, one turn-end message", async (t) => {
  const { turn, after } = cut("task-end-in-turn-unfolded");
  const h = memoryHarnessFor(t)({ turns: [turn] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await settled(h);
  assertNone(h, "the reply rests with no turn-end message: a report is due");
  h.clients[0]?.inject(after);
  await h.until(() => session.idle);
  await settled(h);
  assert.equal(replyCount(h), 1, "the report renders into the reply");
  assertOneAtTheEnd(h);
});

test("a notification folded into the turn keeps the reply closing with its turn-end message", async (t) => {
  const { turn, after } = cut("task-end-in-turn-folded");
  const h = memoryHarnessFor(t)({ turns: [[...turn, ...after]] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await settled(h);
  assertOneAtTheEnd(h);
  assert.equal(replyCount(h), 1);
});

test("an agent that does not say what it folds keeps the turn-end message at the turn's end", async (t) => {
  const { turn } = cut("task-end-in-turn-unfolded");
  const h = memoryHarnessFor(t)({ turns: [turn] });
  h.backend.capabilities = { ...h.backend.capabilities, foldedNotifications: false };
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await settled(h);
  assertOneAtTheEnd(h);
});

test("no report turn comes: the wait ends and the reply closes with its turn-end message", async (t) => {
  const { turn } = cut("task-end-in-turn-unfolded");
  const h = memoryHarnessFor(t)({ turns: [turn] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await settled(h);
  assertNone(h, "the reply rests with no turn-end message: a report is due");
  await h.clock.advance(INJECTED_TURN_WAIT);
  await h.until(() => session.idle);
  await settled(h);
  assertOneAtTheEnd(h);
});

test("a task that ends unfolded inside the owner's next turn leaves one turn-end message, under its report", async (t) => {
  // The recording cut at the main thread's last message before the agent ends: the first turn
  // launches the agent and ends (its result reused), and the owner's next turn is that message,
  // during which the agent ends with no replay.
  const { turn, after } = cut("task-end-in-turn-unfolded");
  const end = turn.findIndex((item) => recordOf(item)?.subtype === "task_updated");
  const start = turn.findLastIndex((item, index) => {
    const record = recordOf(item);
    const event = record?.event as { type?: string } | undefined;
    return (
      index < end &&
      record?.type === "stream_event" &&
      record.parent_tool_use_id === null &&
      event?.type === "message_start"
    );
  });
  const result = turn.at(-1);
  assert.ok(start > 0 && result !== undefined);
  const h = memoryHarnessFor(t)({ turns: [[...turn.slice(0, start), result], turn.slice(start)] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await settled(h);
  await (await session.submit("something else")).done.wait();
  await settled(h);
  h.clients[0]?.inject(after);
  await h.until(() => session.idle);
  await settled(h);
  // The stretch after the owner's second message: one turn-end message, under its last message.
  const second = turnEnds(h).slice(1);
  assert.deepEqual(
    second,
    second.map((_, index) => index === second.length - 1),
    `one turn-end message after the second prompt: ${JSON.stringify(turnEnds(h))}`,
  );
  // The first reply rests for the agent, whose reply is no longer last, so the report renders
  // into the second reply, which rests too, and opens none of its own.
  assert.equal(replyCount(h), 2);
});

// The expired Monitor is the regression; the one whose command exits, folded by its run, is the
// control.
for (const [name, how] of [
  ["monitor-expired-in-turn", "past its deadline"],
  ["monitor-ended-in-turn", "whose command exits"],
] as const) {
  test(`a Monitor ${how} in the turn leaves the reply to its shells' reports`, async (t) => {
    const warnings = logged(t, "warning");
    const { turn, after } = cut(name);
    const h = memoryHarnessFor(t)({ turns: [turn] });
    const session = h.session();
    await (await session.submit("start it")).done.wait();
    await settled(h);
    assertNone(h, "two shells still run: their reports are due");
    // Past the wait for a report turn: nothing is owed for the Monitor, whose end the turn took.
    await h.clock.advance(INJECTED_TURN_WAIT);
    await settled(h);
    assertNone(h, "the shells still run after the wait");
    assert.deepEqual(warnings, [], "no report turn was expected for the Monitor");
    h.clients[0]?.inject(after);
    await h.until(() => session.idle);
    await settled(h);
    assert.equal(replyCount(h), 1, "the reports render into the reply");
    assertOneAtTheEnd(h);
  });
}
