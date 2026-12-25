/**
 * How long `dispatch` waits with each family of events, in microtasks. A step of it made `async`, or
 * an answer given at once that is awaited, adds one, and a `/stop` or a prompt gets in there: what
 * the thread reads then changes in ways no other test shows. A wait added on purpose raises the
 * number here, once the order of what the thread reads was looked at.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { SessionEvent } from "../../../src/agent/seam.ts";
import { settle, taskEnded, taskStarted } from "../../support/task-events.ts";
import { prompted, Tasking, turnEnd } from "./tasking-world.ts";

const LIMIT = { timeout: 20000 };

/** A `Tasking` agent that also schedules: its jobs are an event the session keeps for itself. */
class Scheduling extends Tasking {
  override readonly capabilities = { ...new Tasking().capabilities, scheduledJobs: true };
}

const HOOK: SessionEvent = {
  type: "hook_failed",
  hook: "check",
  callId: null,
  line: "Hook failed",
  text: "no",
};

async function thread(t: TestContext) {
  const { session, plain, says, finish } = await prompted(t, true, new Scheduling());
  const inside = session as unknown as { dispatch(event: SessionEvent): Promise<void> };
  /** The microtasks from the call to its end. */
  const waits = async (event: SessionEvent) => {
    let done = false;
    void inside.dispatch(event).then(() => {
      done = true;
    });
    let count = 0;
    for (; !done && count < 1000; count += 1) await Promise.resolve();
    return count;
  };
  return { plain, says, finish, waits };
}

const started = (callId: string, parentCallId: string | null = null): SessionEvent => ({
  type: "call_started",
  callId,
  toolName: "run",
  input: {},
  parentCallId,
});
const finished = (callId: string): SessionEvent => ({
  type: "call_ended",
  callId,
  isError: false,
  output: "ok",
  images: [],
  fileChange: null,
  model: null,
  parentCallId: null,
});

/** A turn that ended with the subagent `a`, of the call `c1`, still at work on its reply. */
async function outlived(t: TestContext) {
  const r = await thread(t);
  await r.says(started("c1"), taskStarted("a", { kind: "subagent", callId: "c1" }), finished("c1"));
  await r.finish();
  return r;
}

function atMost(count: number, limit: number): void {
  assert.ok(count <= limit, `${count} microtasks, ${limit} at most`);
}

test("an event the session keeps for itself", LIMIT, async (t) => {
  const { waits } = await thread(t);
  atMost(await waits({ type: "scheduled_jobs", jobs: [] }), 2);
});

test("a notification folded into the turn that runs, of no end it keeps", LIMIT, async (t) => {
  const { waits } = await thread(t);
  atMost(await waits({ type: "notification_folded", taskId: "a" }), 1);
});

test("an event fed to the turn that runs", LIMIT, async (t) => {
  const { waits } = await thread(t);
  atMost(await waits(started("c1")), 7);
});

test("a subagent's end, its line written into the turn that runs", LIMIT, async (t) => {
  const { says, waits } = await thread(t);
  await says(taskStarted("a", { kind: "subagent" }));
  atMost(await waits(taskEnded("a", { status: "completed" })), 12);
});

test("a task's end, fed to the reply that holds it", LIMIT, async (t) => {
  const { waits } = await outlived(t);
  atMost(await waits(taskEnded("a", { status: "completed" })), 7);
});

test("an event of a call whose reply is over", LIMIT, async (t) => {
  const { waits } = await outlived(t);
  atMost(await waits(started("c2", "c1")), 9);
});

test("a hook that fails with no turn running", LIMIT, async (t) => {
  const { finish, waits } = await thread(t);
  await finish();
  atMost(await waits(HOOK), 1);
});

test("a turn's end, whole", LIMIT, async (t) => {
  const { plain, waits, finish } = await thread(t);
  atMost(await waits({ ...turnEnd(plain, "Done."), startedBy: "owner" } as SessionEvent), 31);
  await finish();
  await settle();
});
