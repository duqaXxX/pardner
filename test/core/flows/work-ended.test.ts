/**
 * The end of a work, which the core tells the chat once (`ThreadChat.workEnded`): every way a
 * prompt of the owner's ends reaches it, at the real end, and nothing else does. Through the message
 * flows, with the plain agent and the memory chat.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { ResumeRefused } from "../../../src/agent/seam.ts";
import type { ThreadChat, ThreadRef, TurnEndFields } from "../../../src/chat/seam.ts";
import { ThreadSession } from "../../../src/core/sessions/session.ts";
import { OWNER } from "../../support/memory-chat.ts";
import {
  die,
  fail,
  hold,
  PLAIN_WORDS,
  PlainAgent,
  type PlainAgentOptions,
  say,
  scheduledRun,
  suggest,
} from "../../support/plain-agent.ts";
import { taskEnded, taskStarted } from "../../support/task-events.ts";
import { HoldWorld } from "./hold-world.ts";
import { MessagesWorld } from "./messages-world.ts";

const LIMIT = { timeout: 8000 };

/** A plain agent with background tasks and scheduled runs. */
class Full extends PlainAgent {
  constructor(options: PlainAgentOptions = {}) {
    super(options);
    // Over what the options declare (`terminal`, `shell`), which a class field would undo.
    Object.assign(this, {
      capabilities: { ...this.capabilities, backgroundTasks: true, scheduledJobs: true },
    });
  }
}

const world = (t: Parameters<typeof HoldWorld.make>[0], agent: PlainAgent = new Full()) =>
  HoldWorld.make(t, { agent });

/** The ends of work told, as `[thread, durationMs]`. */
const ends = (w: HoldWorld) =>
  w.chat.calls("workEnded").map((call) => [call.ref?.thread, call.args[0]]);

/** A turn the agent opens by itself, after the owner's work ended. */
async function agentTurn(w: HoldWorld, text: string, run = false) {
  const process = w.process();
  if (run) process.emit({ type: "scheduled_run_started" });
  process.emit({ type: "text", text });
  process.emit({
    type: "turn_ended",
    sessionId: process.id,
    startedBy: "agent",
    finalText: text,
    ending: "done",
    steps: 1,
    answers: [],
    tokens: {},
    cost: 0,
  });
  await w.settle();
}

/** A thread whose turn holds, and its process. */
async function working(w: HoldWorld, prompt = "go") {
  (w.agent as PlainAgent).next(hold());
  const ref = await w.opened(prompt);
  assert.equal(w.session(ref).busy, true);
  assert.deepEqual(ends(w), [], "nothing is told while the turn runs");
  return { ref, process: w.process() };
}

test("a prompt's end is told once, beside its turn-end message", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).next(say("done"));
  const ref = await w.opened("hello");
  await w.settle();
  const [[thread, duration] = []] = ends(w);
  assert.equal(thread, ref.thread);
  assert.equal(typeof duration, "number");
  assert.equal(ends(w).length, 1);
  const calls = w.chat.calls().map((call) => call.call);
  assert.ok(calls.includes("showTurnEnd"), calls.join());
});

test("each work is told once: two prompts in turn, two ends", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).next(say("one")).next(say("two"));
  const ref = await w.opened("first");
  await w.says("second", ref.thread);
  await w.settle();
  assert.equal(ends(w).length, 2);
});

test("a prompt queued behind a running one makes one work", LIMIT, async (t) => {
  const w = await world(t);
  const { ref, process } = await working(w);
  (w.agent as PlainAgent).next(say("two"));
  await w.says("then this", ref.thread);
  process.release();
  await w.settle();
  assert.equal(ends(w).length, 1);
});

test("the prompt's message is answered before the end is told", LIMIT, async (t) => {
  const w = await world(t);
  const order: string[] = [];
  (w.agent as PlainAgent).next(say("done"));
  await w.chat.as(OWNER).says(w.channel, "hello", {
    handled: () => order.push(`handled ${ends(w).length}`),
  });
  await w.settle();
  assert.deepEqual(order, ["handled 0"]);
  assert.equal(ends(w).length, 1);
});

test("a turn that ends on an error is told", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).next(fail("boom"));
  await w.opened("hello");
  await w.settle();
  assert.equal(ends(w).length, 1);
});

test("a process that dies in a turn is told once", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).next(say("half"), die());
  await w.opened("hello");
  await w.settle();
  assert.equal(ends(w).length, 1);
});

test("an agent that does not start is told, after the error", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).failNextStart(new Error("no agent here"));
  const ref = await w.opened("hello");
  await w.settle();
  assert.ok(w.chat.calls("tell").length > 0, w.shown(ref).join("|"));
  assert.deepEqual(ends(w), [[ref.thread, null]]);
  const calls = w.chat.calls().map((call) => call.call);
  assert.ok(calls.indexOf("tell") < calls.indexOf("workEnded"), calls.join());
});

test("a bot word that fails before it reaches the agent tells nothing", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).failNextStart(new Error("no agent here"));
  await w.opened(":count one two");
  await w.settle();
  assert.deepEqual(ends(w), []);
});

// The owner types `/word` whatever prefix the agent writes its commands with, and before the session's list of commands is known.
test(
  "an upkeep command whose agent does not start tells no end, whatever the agent's prefix",
  LIMIT,
  async (t) => {
    for (const commandPrefix of [PLAIN_WORDS.commandPrefix, "/"]) {
      class Prefixed extends PlainAgent {
        override readonly words = { ...PLAIN_WORDS, commandPrefix };
      }
      const w = await world(t, new Prefixed());
      (w.agent as PlainAgent).failNextStart(new Error("no agent here"));
      await w.opened("/count one two");
      await w.settle();
      assert.deepEqual(ends(w), [], `top level, ${commandPrefix}`);

      // In a thread whose process was lost, which the message starts again.
      const v = await world(t, new Prefixed());
      (v.agent as PlainAgent).next(say("one"));
      const ref = await v.opened("first");
      await v.settle();
      v.process().emit({ type: "process_lost", reason: "gone" });
      await v.settle();
      const before = ends(v).length;
      (v.agent as PlainAgent).failNextStart(new Error("no agent here"));
      await v.says("/count one two", ref.thread);
      await v.settle();
      assert.equal(ends(v).length, before, `in its thread, ${commandPrefix}`);
    }
  },
);

test("a background task's report belongs to the prompt's work", LIMIT, async (t) => {
  const w = await world(t);
  const { process } = await working(w);
  process.emit(taskStarted("b", { kind: "command" }));
  process.release();
  await w.settle();
  assert.deepEqual(ends(w), [], "the task still runs");
  process.emit(taskEnded("b"));
  await w.settle();
  assert.deepEqual(ends(w), [], "its report is still to come");
  await agentTurn(w, "the command finished");
  assert.equal(ends(w).length, 1);
});

test("a report that never comes ends the work when the wait runs out", LIMIT, async (t) => {
  const w = await world(t);
  const { process } = await working(w);
  process.emit(taskStarted("b", { kind: "command" }));
  process.release();
  await w.settle();
  process.emit(taskEnded("b"));
  await w.settle();
  assert.deepEqual(ends(w), []);
  await w.clock.advance(3600);
  await w.settle();
  assert.equal(ends(w).length, 1);
});

test("a scheduled run after the end tells nothing", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).next(say("done"));
  await w.opened("watch it");
  await w.settle();
  assert.equal(ends(w).length, 1);
  await agentTurn(w, "checked", true);
  assert.equal(ends(w).length, 1);
});

test("a turn the agent opens by itself after the end tells nothing", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).next(say("done"));
  await w.opened("hello");
  await w.settle();
  await agentTurn(w, "by the way");
  assert.equal(ends(w).length, 1);
});

test("a scheduled run inside a turn does not take the prompt's end away", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).next(scheduledRun(), say("done"));
  await w.opened("hello");
  await w.settle();
  assert.equal(ends(w).length, 1);
});

test("a work the owner stops tells nothing", LIMIT, async (t) => {
  const w = await world(t);
  const { ref } = await working(w);
  await w.says("/stop", ref.thread);
  await w.settle();
  assert.equal(w.session(ref).busy, false);
  assert.deepEqual(ends(w), []);
});

test("after a stop the next prompt is told", LIMIT, async (t) => {
  const w = await world(t);
  const { ref } = await working(w);
  await w.says("/stop", ref.thread);
  await w.settle();
  (w.agent as PlainAgent).next(say("done"));
  await w.says("again", ref.thread);
  await w.settle();
  assert.equal(ends(w).length, 1);
});

test("a stopped work tells nothing when its background task ends later", LIMIT, async (t) => {
  const w = await world(t);
  const { ref, process } = await working(w);
  process.emit(taskStarted("b", { kind: "command" }));
  process.release();
  await w.settle();
  await w.says("/stop", ref.thread);
  await w.settle();
  process.emit(taskEnded("b"));
  await w.settle();
  await w.clock.advance(3600);
  await w.settle();
  assert.deepEqual(ends(w), []);
});

test("a deleted prompt tells nothing", LIMIT, async (t) => {
  for (const gone of ["threads", "stop"] as const) {
    const w = await world(t);
    const { ref } = await working(w);
    await w.inbound.deleted?.({ stop: [], threads: [], channels: [], [gone]: [ref] });
    await w.settle();
    assert.deepEqual(ends(w), [], gone);
  }
});

test("a first message the chat says is gone tells nothing", LIMIT, async (t) => {
  const w = await world(t);
  const { ref } = await working(w);
  await w.inbound.rootGone(ref);
  await w.settle();
  assert.deepEqual(ends(w), []);
});

test(
  "a restart drain that drops a queued prompt tells the end once, at the end",
  LIMIT,
  async (t) => {
    const w = await world(t);
    const { ref, process } = await working(w);
    await w.says("queued", ref.thread);
    await w.settle();
    const drained = w.sessions.drain(new AbortController().signal);
    await w.settle();
    assert.deepEqual(ends(w), [], "the turn still runs");
    process.release();
    await w.settle();
    // The drain polls the sessions on the clock.
    await w.clock.advance(60);
    await drained;
    await w.settle();
    assert.equal(ends(w).length, 1);
  },
);

test("a command the agent answers for upkeep tells nothing", LIMIT, async (t) => {
  const w = await world(t);
  const ref = await w.opened(":count one two");
  await w.settle();
  assert.ok(w.shown(ref).some((line) => line.includes("2 words")));
  assert.deepEqual(ends(w), []);
});

test(
  "an upkeep or setting command is read as the agent reads it: any case, any blank",
  LIMIT,
  async (t) => {
    class Settable extends PlainAgent {
      override readonly words = { ...PLAIN_WORDS, model: "brain" };
    }
    for (const prompt of [":COUNT\none two", ":brain big"]) {
      const w = await world(t, new Settable());
      await w.opened(prompt);
      await w.settle();
      assert.deepEqual(ends(w), [], prompt);
    }
  },
);

test("another command of the agent is a work", LIMIT, async (t) => {
  const w = await world(t);
  await w.opened(":echo hello");
  await w.settle();
  assert.equal(ends(w).length, 1);
});

/** Answers the confirmation of the `!command` just sent in `ref`. */
async function confirm(w: HoldWorld, ref: ThreadRef, run: boolean) {
  const asked = await w.asked("shell", ref);
  await w.chat.as(OWNER).answers(asked.requestId, { type: "shell", run });
  await w.settle();
}

test("a shell command is told when it ran, and not when it was declined", LIMIT, async (t) => {
  for (const run of [true, false]) {
    const w = await world(t, new PlainAgent({ shell: {} }));
    (w.agent as PlainAgent).next(say("hi")).next(say("seen"));
    const ref = await w.opened("hello");
    await w.settle();
    const sending = w.says("!echo hi", ref.thread);
    await confirm(w, ref, run);
    await sending;
    // A shell command runs in a process of its own: wait for the end it makes.
    for (let round = 0; run && ends(w).length === 1 && round < 500; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      await w.settle(1);
    }
    assert.equal(ends(w).length, run ? 2 : 1, String(run));
  }
});

/** Holds the agent's next starts until the returned call, which runs them or makes them fail. */
function gatedStart(w: HoldWorld) {
  const agent = w.agent as PlainAgent;
  const start = agent.start.bind(agent);
  let open: (failure?: Error) => void = () => {};
  const gate = new Promise<Error | undefined>((resolve) => {
    open = resolve;
  });
  agent.start = async (...args) => {
    const failure = await gate;
    if (failure !== undefined) throw failure;
    return start(...args);
  };
  return (failure?: Error) => open(failure);
}

/** A thread with one prompt ended and told, its session closed: the next prompt starts a process. */
async function closed(w: HoldWorld) {
  (w.agent as PlainAgent).next(say("one"));
  const ref = await w.opened("first");
  await w.settle();
  await w.session(ref).close();
  assert.equal(ends(w).length, 1);
  return ref;
}

test("a prompt stopped before the agent started tells nothing", LIMIT, async (t) => {
  const w = await world(t);
  const ref = await closed(w);
  const open = gatedStart(w);
  await w.says("again", ref.thread);
  await w.settle();
  const stopping = w.says("/stop", ref.thread);
  await w.settle();
  open();
  await stopping;
  await w.settle();
  assert.equal(ends(w).length, 1);
});

test("a prompt a restart drain drops before the agent started is told", LIMIT, async (t) => {
  const w = await world(t);
  const ref = await closed(w);
  const open = gatedStart(w);
  await w.says("again", ref.thread);
  await w.settle();
  const drained = w.sessions.drain(new AbortController().signal);
  await w.settle();
  open();
  await w.settle();
  await w.clock.advance(60);
  await drained;
  await w.settle();
  assert.equal(ends(w).length, 2);
});

test("a prompt refused by a resume another call asked for is told once", LIMIT, async (t) => {
  const w = await world(t);
  const ref = await closed(w);
  const open = gatedStart(w);
  const session = w.sessions.get(ref.channel, ref.thread);
  assert.ok(session);
  const asked = assert.rejects(session.ensureConnected()); // `/memory`, say
  await w.says("again", ref.thread);
  await w.settle();
  open(new ResumeRefused());
  await asked;
  await w.settle();
  assert.equal(ends(w).length, 2);
});

test("a stopped shell command tells nothing", LIMIT, async (t) => {
  const w = await world(t, new PlainAgent({ shell: {} }));
  (w.agent as PlainAgent).next(say("hi"));
  const ref = await w.opened("hello");
  await w.settle();
  const sending = w.says("!touch started && exec sleep 30", ref.thread);
  const confirmed = confirm(w, ref, true);
  // The command says that it runs.
  for (let round = 0; !existsSync(join(w.folder, "started")); round += 1) {
    assert.ok(round < 500, "the command never started");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await w.says("/stop", ref.thread);
  await Promise.all([confirmed, sending]);
  await w.settle();
  assert.equal(ends(w).length, 1);
});

/** A thread whose turn ended with a background task still running. */
async function behind(w: HoldWorld) {
  const { ref, process } = await working(w);
  process.emit(taskStarted("b", { kind: "command" }));
  process.release();
  await w.settle();
  assert.deepEqual(ends(w), []);
  return ref;
}

test("a background task moved to the terminal with the session tells nothing", LIMIT, async (t) => {
  const w = await world(t, new Full({ terminal: true }));
  const ref = await behind(w);
  const moving = w.says("/terminal", ref.thread);
  const asked = await w.asked("terminal", ref);
  await w.chat.as(OWNER).answers(asked.requestId, { type: "terminal", go: true });
  await moving;
  await w.settle();
  assert.equal(w.session(ref).workingAside, false);
  assert.deepEqual(ends(w), []);
});

test(
  "a work whose reply never lands is told when the session closes, but not for a deletion",
  LIMIT,
  async (t) => {
    for (const forgotten of [false, true]) {
      const w = await world(t);
      (w.agent as PlainAgent).next(say("Half"), hold());
      const ref = await w.opened("hello");
      await w.settle();
      const reply = w.chat.messages(ref.channel, ref.thread).find((m) => m.text.includes("Half"));
      assert.ok(reply);
      w.chat.refuse("closeOut", reply.id);
      // The close of a first message that is gone, then the one of a shutdown.
      if (forgotten) await w.sessions.closeHeld(ref.channel, ref.thread);
      else await w.sessions.closeAll();
      await w.settle();
      assert.equal(ends(w).length, forgotten ? 0 : 1);
    }
  },
);

test("a work moved to the terminal tells nothing", LIMIT, async (t) => {
  const w = await world(t, new PlainAgent({ terminal: true }));
  const { ref } = await working(w);
  await w.says("/terminal", ref.thread);
  await w.settle();
  assert.deepEqual(ends(w), []);
});

test(
  "a prompt cut by a stop before its turn began tells nothing, the next one does",
  LIMIT,
  async (t) => {
    const w = await world(t, new PlainAgent({ promptDuringTurn: true }));
    (w.agent as PlainAgent).next(say("one"));
    const ref = await w.opened("first");
    await w.settle();
    assert.equal(ends(w).length, 1);
    let open = () => {};
    w.process().playGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    await w.says("second", ref.thread);
    await w.settle();
    const stopping = w.says("/stop", ref.thread);
    await w.settle();
    open();
    await stopping;
    await w.settle();
    assert.equal(ends(w).length, 1, "the stopped prompt");
    (w.agent as PlainAgent).next(say("three"));
    await w.says("third", ref.thread);
    await w.settle();
    assert.equal(ends(w).length, 2);
  },
);

test("a prompt sent behind a stop runs as a turn of its own, and is told", LIMIT, async (t) => {
  const w = await world(t, new PlainAgent({ promptDuringTurn: true }));
  (w.agent as PlainAgent).next(say("one"));
  const ref = await w.opened("first");
  await w.settle();
  const process = w.process();
  process.gapCutLeavesRest = true;
  let open = () => {};
  process.playGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  (w.agent as PlainAgent).next(say("three"));
  await w.says("second", ref.thread);
  await w.says("third", ref.thread);
  await w.settle();
  const stopping = w.says("/stop", ref.thread);
  await w.settle();
  open();
  await stopping;
  await w.settle(60);
  assert.equal(ends(w).length, 2);
});

test("a shutdown that cuts a work, with nothing to take it up, tells it once", LIMIT, async (t) => {
  const w = await world(t);
  await working(w);
  await w.sessions.closeAll();
  await w.settle();
  assert.equal(ends(w).length, 1);
});

test("a session whose transcript is gone tells the failed prompt once", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).next(say("one"));
  const ref = await w.opened("first");
  await w.settle();
  await w.session(ref).close();
  w.agent.start = async () => {
    throw new ResumeRefused();
  };
  await w.says("again", ref.thread);
  await w.settle();
  assert.equal(ends(w).length, 2);
});

/** A thread with a background task, and a hold open on its next message `text`, `sending`. */
async function heldBehind(w: HoldWorld, text = "more") {
  const ref = await behind(w);
  const own = w.process();
  // Another session at work in the folder, which makes the next message here ask first.
  (w.agent as PlainAgent).next(hold());
  const neighbour = w.says("beside it");
  await w.answerHold((await w.asked("hold")).ref, true);
  await neighbour;
  await w.settle();
  const sending = w.says(text, ref.thread);
  await w.asked("hold", ref);
  return { ref, own, sending };
}

test("an error while a hold is open is told when the hold is declined", LIMIT, async (t) => {
  for (const error of ["a report turn that fails", "a process that dies"]) {
    const w = await world(t);
    const { ref, own, sending } = await heldBehind(w);
    if (error === "a process that dies") own.emit({ type: "process_lost", reason: "gone" });
    else {
      own.emit(taskEnded("b"));
      own.emit({ type: "text", text: "it failed" });
      own.emit({
        type: "turn_ended",
        sessionId: own.id,
        startedBy: "agent",
        finalText: "it failed",
        ending: "error",
        steps: 1,
        answers: [],
        tokens: {},
        cost: 0,
      });
    }
    await w.settle();
    assert.deepEqual(ends(w), [], `${error}: the hold is open`);
    await w.answerHold(ref, false);
    await sending;
    await w.settle();
    assert.equal(ends(w).length, 1, error);
  }
});

test(
  "an error under a hold is told when the upkeep command it let through fails to start",
  LIMIT,
  async (t) => {
    const w = await world(t);
    const { ref, own, sending } = await heldBehind(w, "/count one two");
    own.emit({ type: "process_lost", reason: "gone" });
    await w.settle();
    (w.agent as PlainAgent).failNextStart(new Error("no agent here"));
    await w.answerHold(ref, true);
    await sending;
    await w.settle();
    assert.equal(ends(w).length, 1);
  },
);

/** The ends of work told in the thread `ref`, as their durations. */
const endsIn = (w: HoldWorld | MessagesWorld, ref: ThreadRef) =>
  w.chat
    .calls("workEnded")
    .filter((call) => call.ref?.thread === ref.thread)
    .map((call) => call.args[0]);

/** Makes every prompt from here on fail before it is queued. */
const refuseSubmits = (t: TestContext) =>
  t.mock.method(ThreadSession.prototype, "submit", async () => {
    throw new Error("not queued");
  });

test("a suggestion sent with /next that fails before it is queued is told", LIMIT, async (t) => {
  const agent = new PlainAgent({ suggestions: true });
  const w = await MessagesWorld.make(t, { agent, lists: true });
  agent.next(say("done"), suggest("run the tests"));
  const ref = await w.opened("add the feature");
  await w.says("/next", ref.thread);
  await w.settle();
  const offer = w.chat.threadLists().at(-1);
  assert.ok(offer);
  assert.equal(endsIn(w, ref).length, 1);
  refuseSubmits(t);
  assert.equal(await w.chat.as(OWNER).picksSuggested(offer.message, true), true);
  await w.settle();
  assert.deepEqual(endsIn(w, ref).slice(1), [null]);
});

test(
  "a /fork prompt that fails before it is queued is told in the copy's thread",
  LIMIT,
  async (t) => {
    const agent = new PlainAgent();
    const w = await MessagesWorld.make(t, { agent });
    const origin = await w.opened("the first task");
    await w.settle();
    refuseSubmits(t);
    await w.says("/fork look into it", origin.thread);
    await w.settle();
    const copy = w.state.threads().find(([, thread]) => thread !== origin.thread);
    assert.ok(copy, "a second thread holds the copy");
    assert.deepEqual(endsIn(w, { channel: copy[0], thread: copy[1] }), [null]);
    assert.equal(endsIn(w, origin).length, 1, "the origin's own work, told before");
  },
);

/** Makes the chat of `session` draw no turn-end message from here on. */
function refuseTurnEnds(session: unknown) {
  const held = session as { thread: ThreadChat };
  const { thread } = held;
  held.thread = new Proxy(thread, {
    get(target, name) {
      if (name !== "openReply") {
        const value = Reflect.get(target, name, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (...args: Parameters<ThreadChat["openReply"]>) => {
        const reply = target.openReply(...args);
        reply.showTurnEnd = async () => false;
        return reply;
      };
    },
  });
}

test("a failed prompt is not given the duration of the work before it", LIMIT, async (t) => {
  const w = await world(t);
  (w.agent as PlainAgent).next(say("one"));
  const ref = await w.opened("first");
  await w.settle();
  // The next work's turn-end message does not land, so the session still owes it.
  refuseTurnEnds(w.session(ref));
  (w.agent as PlainAgent).next(say("two"));
  await w.says("second", ref.thread);
  await w.settle();
  w.process().emit({ type: "process_lost", reason: "gone" });
  await w.settle();
  (w.agent as PlainAgent).failNextStart(new Error("no agent here"));
  await w.says("/echo hi", ref.thread);
  await w.settle();
  assert.equal(ends(w).length, 3);
  assert.equal(ends(w).at(-1)?.[1], null);
});

/** `heldBehind`, then the process is lost under the hold: an error stands, its end not told yet. */
async function lostUnderHold(w: HoldWorld, text = "more") {
  const held = await heldBehind(w, text);
  held.own.emit({ type: "process_lost", reason: "gone" });
  await w.settle();
  assert.deepEqual(endsIn(w, held.ref), []);
  return held;
}

test("the owner's own act under an error and a hold tells nothing", LIMIT, async (t) => {
  const none = { stop: [], threads: [], channels: [] };
  const acts: Record<string, (w: HoldWorld, ref: ThreadRef) => unknown> = {
    "a stop": (w, ref) => w.says("/stop", ref.thread),
    "a stop of the channel": (w) => w.says("/stop"),
    "the thread deleted": (w, ref) => w.inbound.deleted?.({ ...none, threads: [ref] }),
    "the held message deleted": (w, ref) => w.inbound.deleted?.({ ...none, stop: [ref] }),
    "the first message gone": (w, ref) => w.inbound.rootGone(ref),
    "the move to the terminal": (w, ref) => w.says("/terminal", ref.thread),
  };
  for (const [name, act] of Object.entries(acts)) {
    const w = await world(t, new Full({ terminal: true }));
    const { ref, sending } = await lostUnderHold(w);
    await act(w, ref);
    await sending;
    await w.settle();
    assert.deepEqual(endsIn(w, ref), [], name);
  }
});

test("a restart drain that declines the hold still tells the error under it", LIMIT, async (t) => {
  const w = await world(t);
  const { ref, sending } = await lostUnderHold(w);
  const drained = w.sessions.drain(new AbortController().signal);
  await w.settle();
  // The neighbour that made the hold still runs: the drain waits it out on the clock.
  w.process().release();
  await w.settle();
  await w.clock.advance(60);
  await drained;
  await sending;
  await w.settle();
  assert.equal(endsIn(w, ref).length, 1);
});

/** A clock for the sessions, which read `Date.now`. */
function handClock(t: TestContext) {
  const clock = { at: 1_000_000 };
  t.mock.method(Date, "now", () => clock.at);
  return clock;
}

/** The turn-end messages drawn in the thread `ref`, as what each says of its work. */
const drawnIn = (w: HoldWorld, ref: ThreadRef) =>
  w.chat
    .calls("showTurnEnd")
    .filter((call) => call.ref?.thread === ref.thread)
    .map((call) => (call.args[0] as TurnEndFields).work);

test("a lost work told when its hold ends leaves no start to the next one", LIMIT, async (t) => {
  const clock = handClock(t);
  for (const end of ["a hold declined", "an upkeep command let through that fails to start"]) {
    const sends = end !== "a hold declined";
    const w = await world(t);
    const { ref, sending } = await lostUnderHold(w, sends ? "/count one two" : "more");
    const drawn = drawnIn(w, ref).length;
    if (sends) (w.agent as PlainAgent).failNextStart(new Error("no agent here"));
    await w.answerHold(ref, sends);
    await sending;
    await w.settle();
    assert.equal(endsIn(w, ref).length, 1, end);
    assert.equal(drawnIn(w, ref).length, drawn, `${end}: no line is added`);
    clock.at += 3_600_000;
    (w.agent as PlainAgent).next(hold());
    const next = w.says("again", ref.thread);
    await w.answerHold(ref, true);
    await next;
    await w.settle();
    clock.at += 2_000;
    w.process().release();
    await w.settle();
    assert.equal(endsIn(w, ref).at(-1), 2_000, end);
  }
});

test("a close after a declined hold does not time the lost work up to it", LIMIT, async (t) => {
  const clock = handClock(t);
  const w = await world(t);
  const { ref, own, sending } = await heldBehind(w);
  clock.at += 1_000;
  own.emit({ type: "process_lost", reason: "gone" });
  await w.settle();
  await w.answerHold(ref, false);
  await sending;
  await w.settle();
  const before = drawnIn(w, ref).length;
  clock.at += 1_800_000;
  await w.session(ref).close();
  await w.settle();
  const later = drawnIn(w, ref).slice(before);
  assert.ok(
    later.every((work) => work?.durationMs === 1_000),
    JSON.stringify(later),
  );
});

test("a prompt that fails during a scheduled run is told when the run ends", LIMIT, async (t) => {
  const w = await world(t, new Full({ promptDuringTurn: true }));
  (w.agent as PlainAgent).next(say("done"));
  const ref = await w.opened("watch it");
  await w.settle();
  assert.equal(endsIn(w, ref).length, 1);
  const process = w.process();
  // A job the agent lists: the turn it opens by itself is then read as a run.
  process.emit({
    type: "scheduled_jobs",
    jobs: [{ schedule: "*/10 * * * *", recurring: true, prompt: "check" }],
  });
  process.emit({ type: "scheduled_run_started" });
  process.emit({ type: "text", text: "checking" });
  await w.settle();
  process.send = async () => {
    throw new Error("send refused");
  };
  await w.says("and this", ref.thread);
  await w.settle();
  assert.equal(endsIn(w, ref).length, 1, "the run still runs");
  process.emit({
    type: "turn_ended",
    sessionId: process.id,
    startedBy: "agent",
    finalText: "checked",
    ending: "done",
    steps: 1,
    answers: [],
    tokens: {},
    cost: 0,
  });
  await w.settle();
  assert.ok(
    w.shown(ref).some((line) => line.startsWith("Scheduled run")),
    "the turn was a run",
  );
  assert.equal(endsIn(w, ref).length, 2);
});

test(
  "an image captioned as an upkeep command is a work, told on a failed start",
  LIMIT,
  async (t) => {
    const w = await world(t);
    (w.agent as PlainAgent).failNextStart(new Error("no agent here"));
    const ref = w.chat.openThread(w.channel);
    await w.send({
      ref,
      id: ref.thread,
      topLevel: true,
      text: ":count",
      literal: true,
      content: async () => [
        { type: "image", mediaType: "image/png", data: "aGVsbG8=" },
        { type: "text", text: ":count" },
      ],
    });
    await w.settle();
    assert.equal(endsIn(w, ref).length, 1);
  },
);

test("a word sent as content is read as the prompt it would be", LIMIT, async (t) => {
  // `ghost` is upkeep by name, but the session lists no such command: `/ghost` goes as typed.
  class Unlisted extends PlainAgent {
    override readonly words = { ...PLAIN_WORDS, upkeep: [...PLAIN_WORDS.upkeep, "ghost"] };
  }
  const w = await world(t, new Unlisted());
  refuseSubmits(t);
  const ref = await w.opened("/ghost");
  await w.settle();
  assert.equal(endsIn(w, ref).length, 1);
});
