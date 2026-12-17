/**
 * Whether a thread is told to the app as working (`workingAside`) from a background task's end to
 * the end of the turn that reports it. A `false` told in between hides the report turn: every
 * value told is read, not only the last.
 * The end is a terminal `task_updated`, then the `task_notification`, then the report turn. Where
 * a test reads the set of live tasks it replays `session-state-shell.jsonl`, in which the set
 * loses the task after its notification, as the SDK promises; `background.jsonl` is older and
 * empties the set before the update.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { INJECTED_TURN_WAIT } from "../../../../src/core/sessions/constants.ts";
import {
  type Harness,
  type Item,
  isRecord,
  isResult,
  isSystem,
  memoryHarnessFor,
  sdkMessages,
} from "../../../support/sessions.ts";
import { renamedShell, splitBackground, splitShell } from "./helpers.ts";

/** Every value of `workingAside` the chat is told of from here on, in order. */
function recordTold(h: Harness, session: { readonly workingAside: boolean }): boolean[] {
  const told: boolean[] = [];
  const sink = h.chat.botState;
  assert.ok(sink);
  const real = sink.channelChanged.bind(sink);
  Object.assign(sink, {
    channelChanged: (channel: string, check: boolean) => {
      told.push(session.workingAside);
      real(channel, check);
    },
  });
  return told;
}

/** A thread whose background task runs, and every value of `workingAside` told from here on. */
async function running(t: TestContext, split = splitShell) {
  const [first, notice, injected] = split();
  const h: Harness = memoryHarnessFor(t, {}, { botState: true })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await h.until(() => session.workingAside);
  await h.sleep(0.05);
  const told = recordTold(h, session);
  const inject = async (items: readonly Item[]) => {
    h.clients[0]?.inject([...items]);
    await h.sleep(0.05);
  };
  const updated = notice.findIndex(
    (item) => isRecord(item, "system") && isSystem(item, "task_updated"),
  );
  assert.ok(updated >= 0, "the recording holds the terminal update before the notification");
  return {
    h,
    session,
    told,
    inject,
    injected,
    update: notice.slice(0, updated + 1),
    notification: notice.slice(updated + 1),
  };
}

test("a task's terminal update leaves the thread working, before its notification arrives", async (t) => {
  const r = await running(t);
  await r.inject(r.update);
  assert.equal(r.session.workingAside, true);
  assert.ok(!r.told.includes(false), JSON.stringify(r.told));
});

test("a task's notification leaves the thread working, before its report turn starts", async (t) => {
  const r = await running(t);
  await r.inject(r.update);
  await r.inject(r.notification);
  assert.equal(r.session.workingAside, true);
  assert.ok(!r.told.includes(false), JSON.stringify(r.told));
});

test("a notification with no terminal update before it leaves the thread working", async (t) => {
  const r = await running(t);
  await r.inject(r.notification);
  assert.equal(r.session.workingAside, true);
  assert.ok(!r.told.includes(false), JSON.stringify(r.told));
});

test("the thread stays working through the report turn and is told idle once, at its end", async (t) => {
  const r = await running(t);
  await r.inject(r.update);
  await r.inject(r.notification);
  const end = r.injected.findIndex(isResult);
  assert.ok(end > 0);
  await r.inject(r.injected.slice(0, end));
  assert.equal(r.session.workingAside, true);
  assert.ok(!r.told.includes(false), JSON.stringify(r.told));
  await r.inject(r.injected.slice(end));
  await r.h.until(() => !r.session.workingAside);
  await r.h.sleep(0.05);
  assert.deepEqual(r.told, [false]);
});

test("a notification no report turn follows is told idle once the wait is over", async (t) => {
  const r = await running(t);
  await r.inject(r.update);
  await r.inject(r.notification);
  await r.h.clock.advance(INJECTED_TURN_WAIT);
  await r.h.until(() => r.told.at(-1) === false);
  assert.equal(r.session.workingAside, false);
});

test("a terminal update no notification follows, the task already out of the set, is told idle", async (t) => {
  const r = await running(t, splitBackground);
  await r.inject(r.update);
  await r.h.clock.advance(INJECTED_TURN_WAIT);
  await r.h.until(() => r.told.at(-1) === false);
  assert.equal(r.session.workingAside, false);
});

test("a task that ends as another task's report turn opens leaves the thread working past that turn's end", async (t) => {
  const [first, firstNotice, injected] = splitShell();
  const [alone, secondNotice] = renamedShell();
  // Each recording knows its own task alone: in one session the set holds both, then the second.
  const holding = (item: Item, ...taskIds: string[]): Item => {
    assert.ok("record" in item);
    const tasks = taskIds.map((task_id) => ({ task_id, task_type: "local_bash", description: "" }));
    return { record: { ...item.record, tasks } };
  };
  const isSet = (item: Item) => isSystem(item, "background_tasks_changed");
  const second = alone.map((item) =>
    isSet(item) ? holding(item, "barbmqsk1", "bc41other") : item,
  );
  const notice = firstNotice.map((item) => (isSet(item) ? holding(item, "bc41other") : item));
  const h = memoryHarnessFor(t, {}, { botState: true })({ turns: [first, second] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await (await session.submit("start the other")).done.wait();
  await h.until(() => session.workingAside);
  await h.sleep(0.05);
  const told = recordTold(h, session);
  const inject = async (items: readonly Item[]) => {
    h.clients[0]?.inject([...items]);
    await h.sleep(0.05);
  };
  await inject(notice);
  // The report turn has begun and has said nothing yet when the other task ends.
  assert.ok(isSystem(injected[0] as Item, "init"));
  await inject(injected.slice(0, 1));
  await inject(secondNotice);
  await inject(injected.slice(1));
  assert.ok(!session.busy, "the first report turn has ended");
  assert.equal(session.workingAside, true);
  assert.ok(!told.includes(false), JSON.stringify(told));
});

test("the thread reads working while the chat writes the ended task's line", async (t) => {
  const [first, notice] = splitBackground();
  const h = memoryHarnessFor(t, {}, { botState: true, writeDelay: 2 })({ turns: [first] });
  const session = h.session();
  await (await session.submit("start it")).done.wait();
  await h.until(() => session.workingAside);
  await h.sleep(0.05);
  const updated = notice.findIndex(
    (item) => isRecord(item, "system") && isSystem(item, "task_updated"),
  );
  h.clients[0]?.inject(notice.slice(0, updated + 1));
  await h.sleep(0.05);
  // The chat reads the state on its own too (a relay at rest), so what it
  // reads during a write of the session's counts as much as what it is told.
  const read: boolean[] = [];
  const room = h.room as unknown as {
    record(ref: unknown, call: string, args: unknown[]): void;
  };
  const real = room.record.bind(room);
  room.record = (ref, call, args) => {
    if (call === "task") read.push(session.workingAside);
    real(ref, call, args);
  };
  h.clients[0]?.inject(notice.slice(updated + 1));
  await h.until(() => read.length > 0);
  await h.sleep(0.05);
  assert.ok(!read.includes(false), JSON.stringify(read));
  assert.equal(session.workingAside, true);
});

test("the end of a task no reply holds is told as work, for the report turn to come", async (t) => {
  const [first, notice] = splitBackground();
  const started = first.find((item) => isRecord(item, "system") && isSystem(item, "task_started"));
  assert.ok(started);
  const h = memoryHarnessFor(t, {}, { botState: true })({ turns: [sdkMessages("foreground")] });
  const session = h.session();
  await (await session.submit("no task here")).done.wait();
  await h.sleep(0.05);
  h.clients[0]?.inject([started]);
  await h.sleep(0.05);
  assert.equal(session.workingAside, false, "no reply holds the task");
  const told = recordTold(h, session);
  h.clients[0]?.inject(notice.filter((item) => isSystem(item, "task_notification")));
  await h.until(() => session.workingAside);
  await h.sleep(0.05);
  assert.deepEqual(told, [true]);
});
