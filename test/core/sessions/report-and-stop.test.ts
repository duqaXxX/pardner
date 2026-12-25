/**
 * Where a session and its report wait call each other, read from the thread: what a lost process
 * and a stop take from the wait, which of its two questions a task's end asks, and how a report
 * that never came ends. What the wait does by itself is in `report-wait.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { INJECTED_TURN_WAIT } from "../../../src/core/sessions/constants.ts";
import * as texts from "../../../src/core/texts.ts";
import { hold, say } from "../../support/plain-agent.ts";
import { until } from "../../support/settle.ts";
import { settle, taskEnded, taskStarted } from "../../support/task-events.ts";
import { HoldWorld } from "../flows/hold-world.ts";
import { prompted, Tasking, turnEnd } from "./tasking-world.ts";

const LIMIT = { timeout: 20000 };

test(
  "a process lost with a report expected leaves none: the next turn's end shows",
  LIMIT,
  async (t) => {
    const r = await prompted(t);
    await r.says(taskStarted("a", { kind: "subagent" }));
    await r.finish();
    await r.says(taskEnded("a"));
    assert.equal(r.session.idle, false, "a report is expected");
    r.plain.kill();
    await until("the thread is at rest", () => r.session.idle);
    await settle();

    r.agent.next(say("Again."));
    await r.session.submit("again");
    await until("the prompt is answered", () => r.agent.sessions[1]?.prompts.length === 1);
    await until("its turn ended", () => !r.session.busy);
    await settle();
    // The clock has not moved: a wait still standing would not have run out.
    assert.match(r.w.shown(r.ref).at(-1) ?? "", /^Again\.\nworked · /);
  },
);

test("an end line left by one stop is not in the answer to the next", LIMIT, async (t) => {
  const agent = new Tasking();
  const w = await HoldWorld.make(t, { agent });
  agent.next(say("Started."), hold());
  const ref = await w.opened("start it");
  const plain = w.process();
  plain.emit(taskStarted("a", { kind: "subagent" }));
  await settle();
  plain.release();
  await until("the first turn ended", () => !w.session(ref).busy);
  /** What the thread shows of a `/stop` sent while a new turn runs. */
  const stopsATurn = async () => {
    agent.next(say("Working."), hold());
    await w.says("go on", ref.thread);
    await until("the turn holds", () => plain.holding);
    await settle();
    const before = w.shown(ref).length;
    await w.says("/stop", ref.thread);
    await until("the stop is answered", () => w.shown(ref).length >= before + 2);
    await until("the turn ended", () => !w.session(ref).busy);
    await settle();
    return w.shown(ref).slice(before);
  };

  // A turn runs, so the stop keeps the process, and the agent can tell of the subagent's end after
  // the answer: no reply is open for its line, which is left for an answer already sent.
  assert.deepEqual(await stopsATurn(), ["/stop", texts.STOPPED_THREAD]);
  const running = () => w.shown(ref).some((text) => text.includes("still running"));
  assert.equal(running(), true, "the subagent is shown at work");
  plain.emit(taskEnded("a", { status: "stopped" }));
  await until("its end is read", () => !running());
  await settle();

  assert.deepEqual(await stopsATurn(), ["/stop", texts.STOPPED_THREAD]);
});

test("a task that ends while a report turn runs leaves its reply open", LIMIT, async (t) => {
  const r = await prompted(t);
  await r.says(taskStarted("a", { kind: "subagent" }));
  await r.finish();
  r.agent.next(say("Two."), hold());
  await r.session.submit("two");
  await until("the second turn holds", () => r.plain.holding);
  await r.says(taskStarted("b", { kind: "subagent" }));
  await r.finish();

  // The report of `b` is under way, so none is expected any more; `a` ends meanwhile.
  await r.says(taskEnded("b"), { type: "text", text: "Report of b." });
  await r.says(taskEnded("a"));
  const open = () =>
    r.w.messages(r.ref).find((message) => message.text.startsWith("Started."))?.unfinished;
  assert.equal(r.session.busy, true, "the report turn runs");
  assert.equal(open(), true, "the reply of `a` is not ended");

  await r.says(turnEnd(r.plain, "Report of b."));
  await until("the report turn ends it", () => open() === false);
});

test("a stop with a report expected notifies nobody that the work is done", LIMIT, async (t) => {
  const agent = new Tasking();
  const w = await HoldWorld.make(t, { agent });
  agent.next(say("Started."), hold());
  const ref = await w.opened("start it");
  const plain = w.process();
  plain.emit(taskStarted("a", { kind: "subagent" }));
  await settle();
  plain.release();
  await until("the first turn ended", () => !w.session(ref).busy);
  plain.emit(taskEnded("a"));
  await settle();
  assert.equal(w.session(ref).idle, false, "a report is expected");

  const before = w.chat.calls("showStatus").length;
  await w.says("/stop", ref.thread);
  await until("the thread is at rest", () => w.session(ref).idle);
  await settle();
  const set = w.chat.calls("showStatus").slice(before);
  assert.equal(set[0]?.args[0], "done");
  // The owner asked for it: a notification would tell him of his own act.
  for (const { args } of set) assert.equal((args[1] as { notify: boolean }).notify, false);
});

test(
  "what no report came to tell, told in a message of its own, ends as a turn does",
  LIMIT,
  async (t) => {
    const r = await prompted(t);
    await r.finish();
    const failed = { hook: "check", callId: null, line: "Hook failed", text: "no" };
    await r.says(
      { type: "hook_failed", ...failed },
      taskStarted("a", { kind: "subagent" }),
      taskEnded("a"),
    );
    const before = r.w.shown(r.ref).length;
    await r.w.clock.advance(INJECTED_TURN_WAIT);
    await until("it is told", () => r.w.shown(r.ref).length > before);
    await settle();
    assert.match(
      r.w.shown(r.ref).at(-1) ?? "",
      /^\[complete\] Agent "a work" finished\n\[error\] check hook failed\nworked · /,
    );
  },
);
