/**
 * What the core gives a chat that tells its app the bot's state (paged-history design 4.8, item 2):
 * the usage from the daemon's cache, and for each bound channel its folder, the bind check's word,
 * its defaults and the threads working with no prompt open; and when it says something changed.
 */
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { BotChannelState } from "../../src/chat/seam.ts";
import { botStateSource } from "../../src/core/bot-state.ts";
import { type Usage, UsageCache } from "../../src/core/footer.ts";
import { DirectoryMissing, DirectoryUnavailable } from "../../src/core/sessions/errors.ts";
import { setWriter } from "../../src/log.ts";
import { hold, PLAIN_CAPABILITIES, PlainAgent, say, spend } from "../support/plain-agent.ts";
import { settledTurn } from "../support/settle.ts";
import { AskingWorld } from "./flows/asking-world.ts";

/** A plain agent that runs background tasks and reports usage limits. */
class Background extends PlainAgent {
  override readonly capabilities = {
    ...PLAIN_CAPABILITIES,
    promptDuringTurn: true,
    backgroundTasks: true,
  };
}

/** A plain agent that reports usage limits, so its sessions share the usage cache. */
class Costly extends PlainAgent {
  override readonly capabilities = { ...PLAIN_CAPABILITIES, usageLimits: true };
}

const LIMITS: Usage = {
  session: { percent: 12, resetsAt: 1_780_000_900_000 },
  week: { percent: 40, resetsAt: null },
  account: { name: "alice@example.com", plan: "Max" },
};

/** A cache that has read `usage` at `at`. */
async function cacheWith(usage: Usage | null, at: number | null): Promise<UsageCache> {
  const cache = new UsageCache(async () => usage as Usage, { now: () => at ?? 0 });
  if (usage !== null) await cache.refreshIfStale();
  return cache;
}

async function world(t: TestContext, options: { agent?: PlainAgent; usage?: UsageCache } = {}) {
  const w = await AskingWorld.make(t, { ...options, botState: true });
  return w;
}

/** The state of `channel` as the source hands it, or `undefined` when `take` was not called. */
async function stateOf(
  source: ReturnType<typeof botStateSource>,
  channel: string,
  check: boolean,
): Promise<BotChannelState | undefined> {
  let got: BotChannelState | undefined;
  await source.channel(channel, check, (state) => {
    got = state;
  });
  return got;
}

test("the usage is the cache's limits and when they were read, and nothing while it holds none", async (t) => {
  const w = await world(t);
  const make = (usage: () => UsageCache | null) =>
    botStateSource({ state: w.state, sessions: w.sessions, usage });
  assert.equal(make(() => null).usage(), null, "no cache: an agent that reports no limits");
  const empty = await cacheWith(null, null);
  assert.equal(make(() => empty).usage(), null, "nothing read yet");
  const none = await cacheWith({ session: null, week: null, account: null }, 5);
  assert.equal(make(() => none).usage(), null, "an account with no limit has nothing to say");
  const cache = await cacheWith(LIMITS, 1_780_000_000_000);
  assert.deepEqual(make(() => cache).usage(), {
    at: 1_780_000_000_000,
    session: LIMITS.session,
    week: LIMITS.week,
  });
  const weekOnly = await cacheWith({ ...LIMITS, session: null }, 7);
  assert.deepEqual(make(() => weekOnly).usage(), { at: 7, session: null, week: LIMITS.week });
});

test("an account with no plan has a cost in its usage: the latest the sessions noted, dated by the limits when there are any", async (t) => {
  const w = await world(t);
  const make = (usage: () => UsageCache | null) =>
    botStateSource({ state: w.state, sessions: w.sessions, usage });
  const alone = await cacheWith({ session: null, week: null, account: null }, 5);
  alone.noteCost(1.84);
  assert.deepEqual(make(() => alone).usage(), { at: 5, session: null, week: null, cost: 1.84 });
  alone.noteCost(2.5);
  assert.equal(make(() => alone).usage()?.cost, 2.5, "the latest");
  const beside = await cacheWith(LIMITS, 1_780_000_000_000);
  beside.noteCost(0);
  assert.deepEqual(make(() => beside).usage(), {
    at: 1_780_000_000_000,
    session: LIMITS.session,
    week: LIMITS.week,
    cost: 0,
  });
  const none = await cacheWith(null, null);
  assert.equal(make(() => none).usage(), null, "no limit and no cost: nothing to say");
});

test("a turn's end with a cost tells the usage cache of an account with no plan, and one with a plan tells none", async (t) => {
  for (const [plan, cost] of [
    [null, 3.25],
    ["Max", undefined],
  ] as const) {
    const cache = new UsageCache(async () => ({ session: null, week: null, account: null }), {
      now: () => 9,
    });
    const agent = new Costly({ account: { name: "alice@example.com", plan } });
    const w = await world(t, { agent, usage: cache });
    const { session } = w.thread();
    agent.next(say("Done."), spend(3.25));
    await session.submit("work");
    await until(() => !session.busy);
    await settledTurn();
    const source = botStateSource({ state: w.state, sessions: w.sessions, usage: () => cache });
    assert.equal(source.usage()?.cost, cost, `plan ${plan}`);
  }
});

test("the channels are the bound ones; a channel's state is its folder, the bind check's word, the defaults and nothing working", async (t) => {
  const w = await world(t);
  const source = botStateSource({ state: w.state, sessions: w.sessions, usage: () => null });
  assert.deepEqual(source.channels(), [w.channel]);
  assert.deepEqual(await stateOf(source, w.channel, true), {
    folder: w.folder,
    unbound: false,
    state: "usable",
    defaults: { model: "default", effort: "default", mode: "normal" },
    working: [],
  });
  w.state.setDefaults(w.channel, { model: "small", effort: "high", mode: "plan" });
  assert.deepEqual((await stateOf(source, w.channel, false))?.defaults, {
    model: "small",
    effort: "high",
    mode: "plan",
  });
});

test("a channel whose folder was removed is still told: the last folder, its check and the flag", async (t) => {
  const w = await world(t);
  const last = join(w.folder, "last");
  mkdirSync(last);
  w.state.bind(w.channel, last);
  const source = botStateSource({ state: w.state, sessions: w.sessions, usage: () => null });
  assert.equal((await stateOf(source, w.channel, true))?.unbound, false);
  w.state.unbind(w.channel);
  assert.deepEqual(source.channels(), [w.channel]);
  assert.deepEqual(await stateOf(source, w.channel, false), {
    folder: last,
    unbound: true,
    state: "usable",
    defaults: { model: "default", effort: "default", mode: "normal" },
    working: [],
  });
  rmSync(last, { recursive: true });
  assert.equal(
    (await stateOf(source, w.channel, true))?.state,
    "missing",
    "the last folder is checked as a bound one is",
  );
  w.state.bind(w.channel, w.folder);
  assert.equal((await stateOf(source, w.channel, false))?.unbound, false, "a bind clears it");
});

test("a channel not bound, or removed while its folder is checked, gives nothing", async (t) => {
  const w = await world(t);
  const source = botStateSource({ state: w.state, sessions: w.sessions, usage: () => null });
  assert.equal(await stateOf(source, "never-bound", true), undefined);
  const check = w.sessions.unavailable.bind(w.sessions);
  w.sessions.unavailable = async (folder) => {
    w.state.removeChannel(w.channel);
    return check(folder);
  };
  assert.equal(await stateOf(source, w.channel, true), undefined);
});

test("the word of the check stands until a check is asked for: a folder that went missing shows at the next one", async (t) => {
  const w = await world(t);
  const gone = join(w.folder, "later");
  mkdirSync(gone);
  w.state.bind(w.channel, gone);
  const source = botStateSource({ state: w.state, sessions: w.sessions, usage: () => null });
  assert.equal((await stateOf(source, w.channel, true))?.state, "usable");
  rmSync(gone, { recursive: true });
  assert.equal((await stateOf(source, w.channel, false))?.state, "usable", "not checked again");
  assert.equal((await stateOf(source, w.channel, true))?.state, "missing", "checked again");
  assert.equal((await stateOf(source, w.channel, false))?.state, "missing");
  mkdirSync(gone);
  assert.equal((await stateOf(source, w.channel, true))?.state, "usable");
});

test("a word kept for one folder is not used for another: a rebind is checked, with no check asked for", async (t) => {
  const w = await world(t);
  const source = botStateSource({ state: w.state, sessions: w.sessions, usage: () => null });
  assert.equal((await stateOf(source, w.channel, true))?.state, "usable");
  const elsewhere = join(w.folder, "nowhere");
  w.state.bind(w.channel, elsewhere);
  const got = await stateOf(source, w.channel, false);
  assert.deepEqual([got?.folder, got?.state], [elsewhere, "missing"]);
});

test("a bind that lands during the check is not missed: the check runs again and the state names the folder the store ends with", async (t) => {
  const w = await world(t);
  const other = join(w.folder, "other");
  mkdirSync(other);
  const source = botStateSource({ state: w.state, sessions: w.sessions, usage: () => null });
  const check = w.sessions.unavailable.bind(w.sessions);
  const asked: string[] = [];
  w.sessions.unavailable = async (folder) => {
    asked.push(folder);
    if (asked.length === 1) w.state.bind(w.channel, other);
    return check(folder);
  };
  let seen: string | null | undefined;
  await source.channel(w.channel, true, (state) => {
    // Read in the step `take` is called in: nothing awaits between the two.
    seen = w.state.channel(w.channel)?.directory;
    assert.equal(state.folder, seen);
  });
  assert.deepEqual(asked, [w.folder, other]);
  assert.equal(seen, other);
});

test("two checks of one channel in flight, the older finishing last, leave the newer's word", async (t) => {
  const w = await world(t);
  const source = botStateSource({ state: w.state, sessions: w.sessions, usage: () => null });
  const answers: ((v: DirectoryUnavailable | null) => void)[] = [];
  w.sessions.unavailable = () => new Promise((resolve) => answers.push(resolve));
  const taken: string[] = [];
  const check = () => source.channel(w.channel, true, (state) => taken.push(state.state));
  const older = check();
  const newer = check();
  assert.equal(answers.length, 2, "both checks run");
  // The newer saw the folder gone; the older, which started before, saw it still there.
  answers[1]?.(new DirectoryMissing(w.folder));
  await newer;
  answers[0]?.(null);
  await older;
  assert.deepEqual(taken, ["missing"], "the older check's word comes after and is not told");
  assert.equal(
    (await stateOf(source, w.channel, false))?.state,
    "missing",
    "and is not the word kept",
  );
});

test("a check that fails, or that has no word for what it found, gives nothing and breaks nothing", async (t) => {
  const w = await world(t);
  const source = botStateSource({ state: w.state, sessions: w.sessions, usage: () => null });
  const lines: string[] = [];
  const restore = setWriter((line) => lines.push(line));
  t.after(() => setWriter(restore));
  w.sessions.unavailable = async () => {
    throw new Error("the words of the failure");
  };
  assert.equal(await stateOf(source, w.channel, true), undefined);
  assert.ok(
    lines.some((l) => /could not check the bound folder/.test(l)),
    lines.join("\n"),
  );
  assert.ok(
    lines.every((l) => !/the words of the failure/.test(l)),
    "the name only, never the text",
  );
  w.sessions.unavailable = async (folder) => new DirectoryUnavailable(folder, "another reason");
  assert.equal(await stateOf(source, w.channel, true), undefined, "no word for it");
});

test("a thread with a background task and no prompt open is working; one with a prompt open, one with nothing running, and a closed one are not", async (t) => {
  const agent = new Background();
  const w = await world(t, { agent });
  const source = botStateSource({ state: w.state, sessions: w.sessions, usage: () => null });
  const { ref, session } = w.thread();
  const idle = w.thread();
  agent.next(say("Started."), hold());
  await session.submit("watch it");
  await until(() => agent.sessions[0]?.holding === true);
  const plain = agent.sessions[0];
  assert.ok(plain);
  plain.emit({
    type: "task_started",
    taskId: "task-1",
    kind: "other",
    taskType: null,
    description: "watch",
    callId: null,
    agentType: null,
    background: false,
    parentTaskId: null,
  });
  await settledTurn();
  assert.deepEqual((await stateOf(source, w.channel, false))?.working, [], "the prompt is open");
  plain.release();
  await until(() => !session.busy);
  await settledTurn();
  assert.deepEqual(
    (await stateOf(source, w.channel, false))?.working,
    [ref.thread],
    "the turn is over, the task goes on",
  );
  assert.equal(session.workingAside, true);
  assert.equal(idle.session.workingAside, false, "a thread that never ran");
  agent.next(say("Again."), hold());
  await session.submit("one more");
  await until(() => agent.sessions[0]?.holding === true);
  assert.deepEqual((await stateOf(source, w.channel, false))?.working, [], "a new prompt is open");
  plain.release();
  await until(() => !session.busy);
  await settledTurn();
  plain.emit({
    type: "task_ended",
    taskId: "task-1",
    status: "completed",
    summary: "done",
    durationMs: null,
    callId: null,
    report: null,
    reportSent: false,
    foldNamed: false,
  });
  await settledTurn();
  await until(() => !session.workingAside);
  assert.deepEqual((await stateOf(source, w.channel, false))?.working, []);
});

async function until(test: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !test(); round += 1) await settledTurn();
  assert.ok(test(), "the condition came");
}

test("the chat is told when a bind, a defaults word or work in a thread may have changed the channel's state", async (t) => {
  const agent = new Background();
  const w = await world(t, { agent });
  const { session } = w.thread();
  const channelPokes = () => w.chat.botStates.filter((c) => c.of === "channel");
  const before = channelPokes().length;
  agent.next(say("Started."), hold());
  await session.submit("watch it");
  await until(() => agent.sessions[0]?.holding === true);
  const plain = agent.sessions[0];
  assert.ok(plain);
  assert.equal(
    channelPokes().length,
    before,
    "a turn starting changes nothing the state holds: a prompt is open and nothing works aside",
  );
  const mark = channelPokes().length;
  plain.emit({
    type: "task_started",
    taskId: "task-1",
    kind: "other",
    taskType: null,
    description: "watch",
    callId: null,
    agentType: null,
    background: false,
    parentTaskId: null,
  });
  plain.release();
  await until(() => !session.busy);
  await settledTurn();
  assert.equal(channelPokes().length, mark + 1, "the turn's end with a task running, told once");
  assert.ok(
    channelPokes().every((c) => c.of === "channel" && c.channel === w.channel && !c.check),
    "no check asked for by a thread's work",
  );
});
