/**
 * The next start of a bot that was restarted while a session worked (#632): each marked thread is
 * taken up again by a prompt of the bot's own. A stop that marks, then a second world over the
 * same folder, chat and agent.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type AgentBackend, ResumeRefused } from "../../../src/agent/seam.ts";
import type { ThreadRef, ThreadSettings } from "../../../src/chat/seam.ts";
import type { StateStore } from "../../../src/core/state.ts";
import * as texts from "../../../src/core/texts.ts";
import { named } from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { OWNER, workEnds } from "../../support/memory-chat.ts";
import {
  authFail,
  call,
  fail,
  hold,
  PLAIN_CAPABILITIES,
  PlainAgent,
  say,
} from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { MessagesWorld, PLAIN_NAMES } from "./messages-world.ts";
import { ModeAgent, PLAN_MODE } from "./mode-agent.ts";

async function until(what: string, holds: () => boolean): Promise<void> {
  for (let round = 0; round < 1000; round += 1) {
    if (holds()) return;
    await settledTurn();
  }
  assert.fail(`never: ${what}`);
}

const COMMAND_TASK = {
  type: "task_started",
  taskId: "task-1",
  kind: "command",
  taskType: null,
  description: "watch",
  callId: null,
  agentType: null,
  effort: null,
  background: true,
  parentTaskId: null,
} as const;

class Background extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
  };
}

/** A plain agent with a record of trust the test can take back. */
class Trusting extends PlainAgent {
  override readonly capabilities = { ...PLAIN_CAPABILITIES, folderTrust: true };
  trusts = true;
  override folderTrusted = async (): Promise<boolean> => this.trusts;
}

interface Cut {
  readonly first: MessagesWorld;
  readonly ref: ThreadRef;
  /** The id of the message whose prompt the restart cut. */
  readonly cut: string;
  /** The daemon's next start: a new world over the same folder, chat and agent. */
  start(): Promise<MessagesWorld>;
}

/**
 * A thread whose second prompt is running when the daemon stops, marked as a stop does it.
 * `before` runs on the live session, before that prompt.
 */
async function cut(
  t: TestContext,
  agent: AgentBackend & PlainAgent,
  options: {
    readonly before?: (world: MessagesWorld, ref: ThreadRef) => Promise<void>;
    readonly task?: boolean;
  } = {},
): Promise<Cut> {
  const first = await MessagesWorld.make(t, { agent, resumes: true });
  agent.next(say("Ready."));
  const ref = await first.opened("hello");
  const session = () => first.sessions.get(ref.channel, ref.thread);
  await until("idle", () => session()?.busy === false);
  await options.before?.(first, ref);
  agent.next(say("Working."), hold());
  const { id } = await first.says("publish", ref.thread);
  await until("the turn holds", () => agent.sessions.at(-1)?.holding === true);
  if (options.task === true) agent.sessions.at(-1)?.emit(COMMAND_TASK);
  await first.settle();
  first.sessions.markCut();
  first.sessions.keepMarks();
  await first.sessions.closeAll();
  await first.provider.stop();
  return {
    first,
    ref,
    cut: id,
    start: () => MessagesWorld.make(t, { agent, resumes: true, restartOf: first }),
  };
}

const mark = (world: MessagesWorld, ref: ThreadRef) =>
  world.state.thread(ref.channel, ref.thread)?.restart ?? null;

/** What the chat was told of the messages it took up again: their ids, and whether to answer. */
const handled = (world: MessagesWorld) => world.chat.calls("handled").map((call) => call.args);

/** The prompts the agent's processes got from the `after`th on. */
const prompts = (agent: PlainAgent, after = 1) =>
  agent.sessions.slice(after).flatMap((session) => session.prompts.map((p) => p.content));

const caughtUp = async (world: MessagesWorld) => {
  await world.inbound.caughtUp?.();
  await world.settle();
};

const PROMPT = texts.fill(texts.RESTART_PROMPT, { background: "" });

test("a marked thread is taken up again by a prompt of the bot's own, and its cut message answered at the turn's end", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  agent.next(say("Done."), hold());
  const before = world.chat.calls().length;
  await caughtUp(world);
  assert.deepEqual(prompts(agent), [PROMPT]);
  const session = world.sessions.get(stopped.ref.channel, stopped.ref.thread);
  assert.equal(mark(world, stopped.ref), null, "the mark goes with the send");
  assert.deepEqual(handled(world), [], "not before the turn ends");
  assert.equal(session?.workingAside, true, "the thread reads Running");
  agent.sessions.at(-1)?.release();
  await until("the turn ended", () => session?.busy === false);
  await world.settle();
  assert.deepEqual(handled(world), [[[stopped.cut], true]]);
  assert.equal(session?.workingAside, false);
  const calls = world.chat.calls().slice(before);
  const answered = calls.findIndex((call) => call.call === "handled");
  const ended = calls.findIndex((call) => call.call === "showTurnEnd");
  assert.ok(answered !== -1 && ended !== -1 && answered < ended, "the answers come first");
});

test("the prompt names the background work that ended, and nothing else changes in it", async (t) => {
  const agent = new Background();
  const stopped = await cut(t, agent, { task: true });
  const world = await stopped.start();
  agent.next(say("Done."));
  await caughtUp(world);
  const background = texts.fill(texts.RESTART_BACKGROUND, { tasks: "1 shell" });
  assert.deepEqual(prompts(agent), [texts.fill(texts.RESTART_PROMPT, { background })]);
});

test("a chat that refuses drops the mark, and the thread says why unless the message was deleted", async (t) => {
  for (const [reason, line] of [
    ["no-device", texts.NOT_RESUMED],
    ["removed-device", texts.NOT_RESUMED_REMOVED],
    ["deleted", null],
  ] as const) {
    const agent = new PlainAgent();
    const stopped = await cut(t, agent);
    const world = await stopped.start();
    stopped.first.chat.refusesResume = reason;
    const before = world.shown(stopped.ref).length;
    await caughtUp(world);
    assert.equal(mark(world, stopped.ref), null, reason);
    assert.deepEqual(prompts(agent), [], reason);
    assert.deepEqual(world.shown(stopped.ref).slice(before), line === null ? [] : [line], reason);
  }
});

test("a stop under way leaves the marks for the next start, and says which prompts they hold", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  world.sessions.draining = true;
  assert.deepEqual(await world.inbound.caughtUp?.(), [stopped.cut]);
  assert.deepEqual(mark(world, stopped.ref)?.prompts, [stopped.cut]);
  assert.deepEqual(prompts(agent), []);
});

test("a folder no longer trusted refuses the prompt for good", async (t) => {
  const agent = new Trusting();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  agent.trusts = false;
  await caughtUp(world);
  assert.equal(mark(world, stopped.ref), null);
  assert.deepEqual(handled(world), [[[stopped.cut], false]]);
  assert.deepEqual(prompts(agent), []);
});

test("a session that is gone refuses the prompt for good", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  agent.start = async () => {
    throw new ResumeRefused();
  };
  const before = world.shown(stopped.ref).length;
  await caughtUp(world);
  assert.equal(mark(world, stopped.ref), null);
  assert.deepEqual(handled(world), [[[stopped.cut], false]]);
  assert.ok(world.shown(stopped.ref).slice(before).length > 0, "the thread says why");
});

test("a start that fails keeps the mark, and the next prompt sent in the thread drops it", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  const start = agent.start.bind(agent);
  agent.start = async () => {
    throw new Error("the login expired");
  };
  await caughtUp(world);
  assert.deepEqual(mark(world, stopped.ref)?.prompts, [stopped.cut]);
  assert.deepEqual(handled(world), []);
  // A later stop that finds the thread idle leaves the mark of the earlier one as it is.
  const kept = mark(world, stopped.ref);
  world.sessions.markCut();
  assert.deepEqual(mark(world, stopped.ref), kept);
  agent.start = start;
  agent.next(say("Done."));
  await world.says("go on", stopped.ref.thread);
  await world.settle();
  assert.equal(mark(world, stopped.ref), null);
  assert.deepEqual(handled(world), [[[stopped.cut], false]]);
  assert.deepEqual(prompts(agent), ["go on"]);
});

test("a prompt that waits for the owner holds neither the start nor another message", async (t) => {
  const agent = new PlainAgent({ terminal: true });
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  const id = world.state.thread(stopped.ref.channel, stopped.ref.thread)?.sessionId ?? "";
  agent.holders.set(id, [{ id: "77", own: false, busy: false }]);
  await caughtUp(world);
  assert.equal(world.chat.requests().length, 1, "the terminal question waits");
  agent.next(say("Hi."));
  await world.opened("something else");
  assert.deepEqual(prompts(agent), ["something else"]);
  assert.deepEqual(mark(world, stopped.ref)?.prompts, [stopped.cut]);
});

test("threads that were at work side by side are both taken up, with no question of the hold", async (t) => {
  const agent = new PlainAgent();
  const first = await MessagesWorld.make(t, { agent, resumes: true });
  const refs: ThreadRef[] = [];
  for (const prompt of ["one", "two"]) {
    agent.next(say("Ready."));
    refs.push(await first.opened(prompt));
  }
  for (const [index, ref] of refs.entries()) {
    agent.next(say("Working."), hold());
    const session = first.sessions.get(ref.channel, ref.thread);
    await session?.submit("publish", null, undefined, `msg-${index}`);
    await until("the turn holds", () => agent.sessions[index]?.holding === true);
  }
  first.sessions.markCut();
  first.sessions.keepMarks();
  await first.sessions.closeAll();
  await first.provider.stop();
  const world = await MessagesWorld.make(t, { agent, resumes: true, restartOf: first });
  agent.next(say("Going on."), hold());
  agent.next(say("Going on."), hold());
  await caughtUp(world);
  await until("both are sent", () => prompts(agent, 2).length === 2);
  assert.deepEqual(world.chat.requests(), []);
});

test("the owner's no to writing beside a terminal refuses the prompt for good", async (t) => {
  const agent = new PlainAgent({ terminal: true });
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  const id = world.state.thread(stopped.ref.channel, stopped.ref.thread)?.sessionId ?? "";
  agent.holders.set(id, [{ id: "77", own: false, busy: false }]);
  await caughtUp(world);
  const open = world.chat.requests().find((request) => request.ref.thread === stopped.ref.thread);
  assert.equal(open?.request.type, "terminal");
  await world.chat.as(OWNER).answers(open?.requestId ?? "", { type: "terminal", go: false });
  await world.settle();
  assert.equal(mark(world, stopped.ref), null);
  assert.equal(world.shown(stopped.ref).at(-1), texts.NOT_RESUMED);
  assert.deepEqual(handled(world), [[[stopped.cut], false]]);
  assert.deepEqual(prompts(agent), []);
});

/** A terminal that holds the cut session, so that the resume prompt asks `Send here`. */
function held(agent: PlainAgent, world: MessagesWorld, ref: ThreadRef): void {
  const id = world.state.thread(ref.channel, ref.thread)?.sessionId ?? "";
  agent.holders.set(id, [{ id: "77", own: false, busy: false }]);
}

test("a `Send here` that cannot be posted is not the owner's no: the mark stays", async (t) => {
  const agent = new PlainAgent({ terminal: true });
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  held(agent, world, stopped.ref);
  const thread = world.provider.thread.bind(world.provider);
  t.mock.method(world.provider, "thread", (ref: ThreadRef) => {
    const real = thread(ref);
    return new Proxy(real, {
      get(target, property) {
        if (property === "ask") {
          return async () => {
            throw new Error("the chat is down");
          };
        }
        const member = Reflect.get(target, property, target);
        return typeof member === "function" ? member.bind(target) : member;
      },
    });
  });
  await caughtUp(world);
  assert.deepEqual(mark(world, stopped.ref)?.prompts, [stopped.cut]);
  assert.deepEqual(handled(world), []);
  assert.deepEqual(prompts(agent), []);
  assert.equal(world.shown(stopped.ref).at(-1), texts.NOT_RESUMED);
});

test("a resume prompt that a stop or the owner drops writes no `Not sent.` and no refusal of a restart", async (t) => {
  // When the stop comes: with `Send here` open, or while the terminals are still looked up, with
  // one there to ask about or with none, so that the send itself is what is refused.
  for (const [how, when] of [
    ["drain", "asked"],
    ["stop", "asked"],
    ["no", "asked"],
    ["drain", "looking"],
    ["stop", "looking"],
    ["drain", "sending"],
  ] as const) {
    const case_ = `${how} ${when}`;
    const agent = new PlainAgent({ terminal: true });
    const stopped = await cut(t, agent);
    const world = await stopped.start();
    if (when !== "sending") held(agent, world, stopped.ref);
    const gate = new AsyncEvent();
    t.after(() => gate.set());
    let looking = false;
    const look = agent.sessionHolders?.bind(agent);
    assert.ok(look);
    agent.sessionHolders = async (id) => {
      looking = true;
      if (when !== "asked") await gate.wait();
      return look(id);
    };
    const before = world.shown(stopped.ref).length;
    await caughtUp(world);
    await until("the terminals are looked at", () => looking);
    const open = world.chat.requests().find((request) => request.ref.thread === stopped.ref.thread);
    if (how === "drain") {
      const ended = new AbortController();
      const draining = world.sessions.drain(ended.signal);
      ended.abort();
      await draining;
    } else if (how === "stop") await world.inbound.stop(stopped.ref);
    else {
      await world.chat.as(OWNER).answers(open?.requestId ?? "", { type: "terminal", go: false });
    }
    gate.set();
    await world.settle();
    const said = world.shown(stopped.ref).slice(before).join("\n");
    assert.ok(!said.includes(texts.NOT_SENT), `${case_}: ${said}`);
    assert.ok(!said.includes(texts.RESTARTING), `${case_}: ${said}`);
    assert.deepEqual(prompts(agent), [], case_);
    assert.equal(mark(world, stopped.ref) === null, how !== "drain", case_);
  }
});

test("a start blocked by an install keeps the mark, and the thread says so", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  world.sessions.startsBlocked = true;
  await caughtUp(world);
  assert.equal(world.shown(stopped.ref).at(-1), texts.RESTARTING);
  assert.deepEqual(mark(world, stopped.ref)?.prompts, [stopped.cut]);
  assert.deepEqual(handled(world), []);
  assert.equal(ends(world).length, 1, "the cut work has not ended");
});

test("/stop drops a prompt on its way, and says the work will not be resumed", async (t) => {
  for (const where of ["thread", "channel"] as const) {
    const agent = new PlainAgent();
    const stopped = await cut(t, agent);
    const world = await stopped.start();
    const gate = new AsyncEvent();
    t.after(() => gate.set());
    const start = agent.start.bind(agent);
    agent.start = async (options, requests) => {
      await gate.wait();
      return start(options, requests);
    };
    const before = world.shown(stopped.ref).length;
    await caughtUp(world);
    const session = world.sessions.get(stopped.ref.channel, stopped.ref.thread);
    assert.equal(session?.workingAside, true, "Running from the submit, the start included");
    await world.says("/stop", where === "thread" ? stopped.ref.thread : undefined);
    await world.settle();
    gate.set();
    await world.settle();
    assert.equal(mark(world, stopped.ref), null, where);
    assert.deepEqual(handled(world), [[[stopped.cut], false]], where);
    assert.deepEqual(prompts(agent), [], where);
    assert.deepEqual(
      world.shown(stopped.ref).slice(before),
      where === "thread" ? ["/stop", texts.RESTART_GIVEN_UP] : [texts.RESTART_GIVEN_UP],
      where,
    );
  }
});

test("/stop in a marked thread with nothing running says the work will not be resumed", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  agent.start = async () => {
    throw new Error("the login expired");
  };
  await caughtUp(world);
  const before = world.shown(stopped.ref).length;
  await world.says("/stop", stopped.ref.thread);
  await world.settle();
  assert.deepEqual(world.shown(stopped.ref).slice(before), ["/stop", texts.RESTART_GIVEN_UP]);
  assert.equal(mark(world, stopped.ref), null);
});

test("a move to the terminal drops a mark that waits", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  await world.sessions.get(stopped.ref.channel, stopped.ref.thread)?.moveToTerminal();
  assert.equal(mark(world, stopped.ref), null);
});

test("a second restart before the prompt is sent finds the mark and resumes later", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  const start = agent.start.bind(agent);
  agent.start = async (options, requests) => {
    await gate.wait();
    return start(options, requests);
  };
  const before = world.shown(stopped.ref).length;
  await caughtUp(world);
  const ended = new AbortController();
  const draining = world.sessions.drain(ended.signal);
  ended.abort();
  await draining;
  world.sessions.markCut();
  world.sessions.keepMarks();
  const closing = world.sessions.closeAll();
  gate.set();
  await closing;
  await world.provider.stop();
  assert.deepEqual(mark(world, stopped.ref)?.prompts, [stopped.cut]);
  assert.deepEqual(handled(world), []);
  // The bot's own prompt is in no note of messages not sent.
  const said = world.shown(stopped.ref).slice(before).join("\n");
  assert.ok(!said.includes("The bot has restarted"), said);
  agent.start = start;
  agent.next(say("Done."));
  const third = await MessagesWorld.make(t, { agent, resumes: true, restartOf: stopped.first });
  await caughtUp(third);
  assert.deepEqual(prompts(agent), [PROMPT]);
});

test("a second restart during the resumed turn marks it again and answers nothing", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  agent.next(say("Going on."), hold());
  await caughtUp(world);
  await until("the turn holds", () => agent.sessions.at(-1)?.holding === true);
  await world.settle();
  world.sessions.markCut();
  world.sessions.keepMarks();
  await world.sessions.closeAll();
  assert.deepEqual(mark(world, stopped.ref)?.prompts, [stopped.cut]);
  assert.deepEqual(handled(world), []);
});

/** A plan-mode agent, its thread cut while planning, with bypass waiting for the approval. */
async function cutPlanning(t: TestContext, agent: ModeAgent) {
  return cut(t, agent, {
    before: async (world, ref) => {
      const session = world.sessions.get(ref.channel, ref.thread);
      await session?.ask({ plan: true });
      await session?.ask({ bypass: true });
    },
  });
}

// What the chat last showed of a session planning with bypass waiting.
const LOGGED: ThreadSettings = { model: "default", effort: "default", mode: "plan", bypass: true };
const PLAN_OFF = named(texts.PLAN_LOST_BYPASS_OFF, PLAIN_NAMES);

test("plan mode and the bypass that waited are back before the prompt", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  assert.deepEqual(mark(stopped.first, stopped.ref)?.plan, { bypass: "owner" });
  const world = await stopped.start();
  const before = world.shown(stopped.ref).length;
  await world.inbound.planLost?.(stopped.ref, LOGGED);
  agent.next(say("Planning on."), hold());
  await caughtUp(world);
  await until("the turn holds", () => agent.sessions.at(-1)?.holding === true);
  assert.deepEqual(prompts(agent), [PROMPT]);
  const session = world.sessions.get(stopped.ref.channel, stopped.ref.thread);
  assert.deepEqual([session?.settings().mode, session?.settings().bypass], ["plan", true]);
  assert.deepEqual(
    world
      .shown(stopped.ref)
      .slice(before)
      .filter((line) => line.startsWith("Plan mode")),
    [],
  );
});

test("the settings a thread shows after a restart have the bypass that waits again", async (t) => {
  const agent = new ModeAgent({ plan: true, models: true });
  t.after(() => agent.openGates());
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  const asked = new AsyncEvent();
  agent.gates.setPermissionMode = asked;
  agent.next(say("Planning on."), hold());
  await world.inbound.caughtUp?.();
  // The settings are shown once something says which model runs.
  await until("plan is asked", () => agent.recorded[1]?.modes.includes(PLAN_MODE) === true);
  agent.sessions.at(-1)?.emit({ type: "model_changed", model: "small-1" });
  await settledTurn();
  asked.set();
  await until("the turn holds", () => agent.sessions.at(-1)?.holding === true);
  const shown = world.chat.calls("settingsChanged").map((call) => call.args[0] as ThreadSettings);
  assert.deepEqual([shown.at(-1)?.mode, shown.at(-1)?.bypass], ["plan", true]);
});

test("when plan cannot be put back, nothing is sent and the thread says both", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  const start = agent.start.bind(agent);
  agent.start = async (...args) => {
    const session = await start(...args);
    session.setPermissionMode = async () => {
      throw new Error("no such mode");
    };
    return session;
  };
  const before = world.shown(stopped.ref).length;
  await world.inbound.planLost?.(stopped.ref, LOGGED);
  await caughtUp(world);
  assert.deepEqual(prompts(agent), []);
  assert.equal(mark(world, stopped.ref), null);
  assert.deepEqual(world.shown(stopped.ref).slice(before), [PLAN_OFF, texts.NOT_RESUMED]);
  assert.deepEqual(handled(world), [[[stopped.cut], false]]);
  assert.equal(ends(world).length, 1, "a resume that sent nothing ends no work");
});

test("a process lost between the plan switch and the send: nothing is sent, and one line", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  const start = agent.start.bind(agent);
  agent.start = async (...args) => {
    const client = await start(...args);
    const set = client.setPermissionMode.bind(client);
    client.setPermissionMode = async (mode) => {
      const answered = await set(mode);
      agent.sessions.at(-1)?.kill();
      const session = world.sessions.get(stopped.ref.channel, stopped.ref.thread);
      await until("the loss is read", () => session?.connected === false);
      return answered;
    };
    return client;
  };
  await world.inbound.planLost?.(stopped.ref, LOGGED);
  const before = world.shown(stopped.ref).length;
  await caughtUp(world);
  assert.deepEqual(prompts(agent), []);
  assert.equal(mark(world, stopped.ref), null);
  assert.deepEqual(world.shown(stopped.ref).slice(before), [PLAN_OFF, texts.NOT_RESUMED]);
});

test("a folder that starts in plan, whose mark goes unsent with bypass waiting, says bypass is off", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  const before = world.shown(stopped.ref).length;
  stopped.first.chat.refusesResume = "no-device";
  await caughtUp(world);
  assert.deepEqual(world.shown(stopped.ref).slice(before), [
    named(texts.PLAN_STAYS_BYPASS_OFF, PLAIN_NAMES),
    texts.NOT_RESUMED,
  ]);
});

test("a mark in plan that the chat refuses writes the kept line once, then why", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  await world.inbound.planLost?.(stopped.ref, LOGGED);
  const before = world.shown(stopped.ref).length;
  stopped.first.chat.refusesResume = "no-device";
  await caughtUp(world);
  assert.deepEqual(world.shown(stopped.ref).slice(before), [PLAN_OFF, texts.NOT_RESUMED]);
});

test("/plan off in a marked thread takes plan out of the mark and drops the line kept for it", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  await world.inbound.planLost?.(stopped.ref, LOGGED);
  await world.says("/plan off", stopped.ref.thread);
  await world.settle();
  assert.equal(mark(world, stopped.ref)?.plan, null);
  const before = world.shown(stopped.ref).length;
  stopped.first.chat.refusesResume = "no-device";
  await caughtUp(world);
  assert.deepEqual(world.shown(stopped.ref).slice(before), [texts.NOT_RESUMED]);
});

test("a chat that cannot take work up again marks nothing", async (t) => {
  const agent = new PlainAgent();
  const world = await MessagesWorld.make(t, { agent });
  agent.next(say("Working."), hold());
  const ref = await world.opened("hello");
  world.sessions.markCut();
  assert.equal(mark(world, ref), null);
  await settledTurn();
});

test("a mark that cannot be written off as the prompt is sent does not fail the prompt", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  // The write of the send fails, after the memory has changed, as in the store.
  const state = world.state as unknown as {
    write: (...args: unknown[]) => void;
    setRestartMarks: StateStore["setRestartMarks"];
  };
  const set = world.state.setRestartMarks.bind(world.state);
  state.setRestartMarks = (marks) => {
    const write = state.write;
    state.setRestartMarks = set;
    state.write = () => {
      throw new Error("ENOSPC");
    };
    try {
      set(marks);
    } finally {
      state.write = write;
    }
  };
  agent.next(say("Done."), hold());
  const before = world.shown(stopped.ref).length;
  await caughtUp(world);
  await until("the turn holds", () => agent.sessions.at(-1)?.holding === true);
  agent.sessions.at(-1)?.release();
  await world.settle();
  assert.deepEqual(handled(world), [[[stopped.cut], true]]);
  assert.equal(mark(world, stopped.ref), null);
  assert.ok(!world.shown(stopped.ref).slice(before).join("\n").includes("ENOSPC"));
});

const EXPIRED = "Login expired: run signin";

test("a resumed turn the login failed with nothing done keeps its mark, at each start anew", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  let world = await stopped.start();
  const kept = mark(world, stopped.ref);
  for (const start of [1, 2]) {
    agent.next(authFail(EXPIRED));
    const before = world.shown(stopped.ref).length;
    await caughtUp(world);
    assert.deepEqual(mark(world, stopped.ref), kept, `start ${start}`);
    assert.deepEqual(handled(world).at(-1), [[stopped.cut], false], `start ${start}`);
    assert.equal(handled(world).length, start);
    assert.equal(ends(world).length, 1, `start ${start}: the work goes on at the next one`);
    const said = world.shown(stopped.ref).slice(before).join("\n");
    assert.ok(said.includes("signin"), `the thread says how to log in: ${said}`);
    world.sessions.markCut();
    world.sessions.keepMarks();
    await world.sessions.closeAll();
    await world.provider.stop();
    world = await MessagesWorld.make(t, { agent, resumes: true, restartOf: stopped.first });
    assert.deepEqual(mark(world, stopped.ref), kept, `after the stop of start ${start}`);
  }
  // A prompt of the owner's drops it, as any mark that waits.
  agent.next(authFail(EXPIRED));
  await caughtUp(world);
  agent.next(say("Done."));
  await world.says("go on", stopped.ref.thread);
  await world.settle();
  assert.equal(mark(world, stopped.ref), null);
  assert.equal(ends(world).length, 2);
});

test("any other failed turn leaves no mark, so that none is resumed in a loop", async (t) => {
  for (const [what, steps] of [
    ["another failure", [fail("The request failed.")]],
    ["the login after a word", [say("Looking."), authFail(EXPIRED)]],
    ["the login after a call", [call("bash", { command: "ls" }), authFail(EXPIRED)]],
  ] as const) {
    const agent = new PlainAgent();
    const stopped = await cut(t, agent);
    const world = await stopped.start();
    agent.next(...steps);
    await caughtUp(world);
    await world.settle();
    assert.equal(mark(world, stopped.ref), null, what);
    assert.deepEqual(handled(world), [[[stopped.cut], true]], what);
  }
});

test("a prompt the owner wrote into the resumed turn has given the mark up", async (t) => {
  const agent = new Background();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  const start = agent.start.bind(agent);
  agent.start = async (...args) => {
    const session = await start(...args);
    const plain = agent.sessions.at(-1);
    if (plain) plain.playGate = gate.wait();
    return session;
  };
  agent.next(authFail(EXPIRED));
  await caughtUp(world);
  await until("the prompt is sent", () => prompts(agent).length === 1);
  await world.says("and tag it", stopped.ref.thread);
  await until("it is sent too", () => prompts(agent).length === 2);
  gate.set();
  await world.settle();
  assert.equal(mark(world, stopped.ref), null);
});

test("a login failure between the marks and the chat's stop keeps the mark as it was", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  const kept = mark(world, stopped.ref);
  agent.next(hold(), authFail(EXPIRED));
  await caughtUp(world);
  await until("the turn holds", () => agent.sessions.at(-1)?.holding === true);
  await world.settle();
  world.sessions.markCut();
  agent.sessions.at(-1)?.release();
  await world.settle();
  world.sessions.keepMarks();
  assert.deepEqual(mark(world, stopped.ref), kept);
});

test("a mark given back keeps plan mode, and tells its end if it is given up", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  const kept = mark(world, stopped.ref);
  await world.inbound.planLost?.(stopped.ref, LOGGED);
  agent.next(authFail(EXPIRED));
  await caughtUp(world);
  assert.deepEqual(mark(world, stopped.ref), kept);
  const session = world.sessions.get(stopped.ref.channel, stopped.ref.thread);
  agent.sessions.at(-1)?.kill();
  await until("the loss is read", () => session?.connected === false);
  await world.settle();
  const before = world.shown(stopped.ref).length;
  await world.says("/stop", stopped.ref.thread);
  await world.settle();
  assert.deepEqual(world.shown(stopped.ref).slice(before), [
    "/stop",
    PLAN_OFF,
    texts.RESTART_GIVEN_UP,
  ]);
});

test("a mark given back while the bot stops keeps the plan mode the drain ended in", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  const kept = mark(world, stopped.ref);
  agent.next(hold(), authFail(EXPIRED));
  await caughtUp(world);
  await until("the turn holds", () => agent.sessions.at(-1)?.holding === true);
  await world.settle();
  world.sessions.markCut();
  await world.sessions.tellPlanLosses();
  agent.sessions.at(-1)?.release();
  await world.settle();
  assert.deepEqual(mark(world, stopped.ref), kept);
});

test("the owner's message after a login that failed the resumed turn keeps plan and its bypass", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  await world.inbound.planLost?.(stopped.ref, LOGGED);
  agent.next(authFail("Login expired"));
  await caughtUp(world);
  assert.notEqual(mark(world, stopped.ref), null, "the mark is given back");
  agent.next(say("Done."));
  await world.says("go on", stopped.ref.thread);
  await world.settle();
  const session = world.sessions.get(stopped.ref.channel, stopped.ref.thread);
  assert.equal(agent.recorded.at(-1)?.current, PLAN_MODE);
  assert.equal(session?.settings().bypass, true);
});

test("the owner's message after a resume whose start failed does not run in plan", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  await world.inbound.planLost?.(stopped.ref, LOGGED);
  const start = agent.start.bind(agent);
  agent.start = async () => {
    throw new Error("no start");
  };
  await caughtUp(world);
  agent.start = start;
  agent.next(say("Done."));
  await world.says("go on", stopped.ref.thread);
  await world.settle();
  assert.notEqual(agent.recorded.at(-1)?.current, PLAN_MODE);
});

test("a command whose output goes to the agent gives a standing mark up, as a message does", async (t) => {
  const agent = new ModeAgent({ plan: true, shell: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  const start = agent.start.bind(agent);
  agent.start = async () => {
    throw new Error("no start");
  };
  await caughtUp(world);
  agent.start = start;
  assert.notEqual(mark(world, stopped.ref), null, "the mark stands");
  agent.next(say("Done."));
  const sending = world.says("!echo hi", stopped.ref.thread);
  const shell = await world.asked("shell", stopped.ref);
  await world.chat.as(OWNER).answers(shell.requestId, { type: "shell", run: true });
  await sending;
  await until("the output is sent", () => prompts(agent).length > 0);
  assert.equal(mark(world, stopped.ref), null);
});

test("a mode the owner set during the failed turn is the one the mark gives back", async (t) => {
  const agent = new ModeAgent({ plan: true });
  const stopped = await cutPlanning(t, agent);
  const world = await stopped.start();
  agent.next(hold(), authFail(EXPIRED));
  await caughtUp(world);
  await until("the turn holds", () => agent.sessions.at(-1)?.holding === true);
  await world.says("/plan off", stopped.ref.thread);
  await world.settle();
  agent.sessions.at(-1)?.release();
  await world.settle();
  assert.equal(mark(world, stopped.ref)?.plan, null);
  assert.deepEqual(mark(world, stopped.ref)?.prompts, [stopped.cut]);
});

test("what a restart mark still owes is forgotten with its thread", async (t) => {
  for (const how of ["delete", "cleanup"] as const) {
    const world = await MessagesWorld.make(t, { agent: new PlainAgent() });
    const ref = await world.opened("hello");
    await world.settle();
    const owed = () => world.sessions.restartHeld(ref.channel, ref.thread);
    const first = owed();
    world.sessions.liveThreads();
    assert.equal(owed(), first, "kept while the thread is");
    if (how === "delete") {
      world.sessions.holdDeleted(ref.channel, ref.thread);
      await world.sessions.closeHeld(ref.channel, ref.thread);
    } else {
      await world.sessions.get(ref.channel, ref.thread)?.close();
      world.state.removeThread(ref.channel, ref.thread);
      world.sessions.liveThreads();
    }
    assert.notStrictEqual(owed(), first, how);
  }
});

test("work given up while the failed turn's end is drawn is not given back", async (t) => {
  for (const word of ["/stop", "go on"]) {
    const agent = new Background();
    const stopped = await cut(t, agent);
    const world = await stopped.start();
    const drawing = new AsyncEvent();
    const gate = new AsyncEvent();
    t.after(() => gate.set());
    // The end of the resumed turn's reply, the first one drawn, waits on the chat.
    let first = true;
    const thread = world.provider.thread.bind(world.provider);
    t.mock.method(world.provider, "thread", (ref: ThreadRef) => {
      const real = thread(ref);
      return new Proxy(real, {
        get: (target, key) => {
          if (key !== "openReply") {
            const member = Reflect.get(target, key);
            return typeof member === "function" ? member.bind(target) : member;
          }
          return (...args: Parameters<typeof target.openReply>) => {
            const reply = target.openReply(...args);
            const finish = reply.finish.bind(reply);
            reply.finish = async (...rest: Parameters<typeof finish>) => {
              if (first) {
                first = false;
                drawing.set();
                await gate.wait();
              }
              return finish(...rest);
            };
            return reply;
          };
        },
      });
    });
    agent.next(authFail(EXPIRED));
    await caughtUp(world);
    await drawing.wait();
    agent.next(say("Done."));
    const said = world.says(word, stopped.ref.thread);
    // A prompt is sent into the turn that is ending; `/stop` waits for its end.
    if (word === "go on") await until("it is sent", () => prompts(agent).length === 2);
    gate.set();
    await said;
    await world.settle();
    assert.equal(mark(world, stopped.ref), null, word);
  }
});

const ends = (world: MessagesWorld) => workEnds(world.chat);

test("work a restart takes up is told ended once, when the resumed turn ends, after the answer", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  assert.equal(ends(stopped.first).length, 1, "the first prompt's end, none for the cut one");
  const world = await stopped.start();
  agent.next(say("Done."));
  const before = world.chat.calls().length;
  await caughtUp(world);
  await until("told", () => ends(world).length === 2);
  const calls = world.chat
    .calls()
    .slice(before)
    .map((call) => call.call);
  assert.ok(calls.indexOf("handled") < calls.indexOf("workEnded"), calls.join());
});

test("a resume that is refused tells no end", async (t) => {
  for (const reason of ["no-device", "removed-device", "deleted"] as const) {
    const agent = new PlainAgent();
    const stopped = await cut(t, agent);
    const world = await stopped.start();
    stopped.first.chat.refusesResume = reason;
    await caughtUp(world);
    assert.equal(ends(world).length, 1, reason);
  }
});

test("a restart drain that drops the resume prompt tells no end", async (t) => {
  const agent = new PlainAgent();
  const stopped = await cut(t, agent);
  const world = await stopped.start();
  const gate = new AsyncEvent();
  t.after(() => gate.set());
  const start = agent.start.bind(agent);
  agent.start = async (options, requests) => {
    await gate.wait();
    return start(options, requests);
  };
  await world.inbound.caughtUp?.();
  await world.settle();
  const drained = world.sessions.drain(new AbortController().signal);
  await world.settle();
  gate.set();
  await world.settle();
  await world.clock.advance(60);
  await drained;
  await world.settle();
  assert.equal(ends(world).length, 1);
});

test("what every thread did is told once the read-back is whole, so that a restart writes what changed", async (t) => {
  const world = await MessagesWorld.make(t, { agent: new PlainAgent() });
  const told = t.mock.method(world.sessions.recorder, "tellAll");
  assert.equal(told.mock.callCount(), 0);
  await caughtUp(world);
  assert.equal(told.mock.callCount(), 1);
});
