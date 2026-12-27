/**
 * What the core gives a chat that tells its app the bot's state (paged-history design 4.8, item 2):
 * the usage from the daemon's cache, and for each bound channel its folder, the bind check's word,
 * its defaults and the threads working with no prompt open; and when it says something changed.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { BotChannelState } from "../../src/chat/seam.ts";
import { botStateSource } from "../../src/core/bot-state.ts";
import { INJECTED_TURN_WAIT } from "../../src/core/sessions/constants.ts";
import { DirectoryMissing, DirectoryUnavailable } from "../../src/core/sessions/errors.ts";
import { RUN_SECONDS, type Usage, UsageCache } from "../../src/core/turn-end.ts";
import { getLogger, setWriter } from "../../src/log.ts";
import { FakeClock } from "../support/fake-clock.ts";
import { git, gitInit } from "../support/git-layouts.ts";
import { HOSTS, hasGithubRemote } from "../support/github-host.ts";
import { hold, PLAIN_CAPABILITIES, PlainAgent, say, spend } from "../support/plain-agent.ts";
import { settledTurn } from "../support/settle.ts";
import { AskingWorld } from "./flows/asking-world.ts";
import { WithFolderTrust } from "./flows/messages-world.ts";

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
    botStateSource({ state: w.state, sessions: w.sessions, agent: w.agent, hosts: HOSTS, usage });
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
    botStateSource({ state: w.state, sessions: w.sessions, agent: w.agent, hosts: HOSTS, usage });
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
    const source = botStateSource({
      state: w.state,
      sessions: w.sessions,
      agent: w.agent,
      hosts: HOSTS,
      usage: () => cache,
    });
    assert.equal(source.usage()?.cost, cost, `plan ${plan}`);
  }
});

test("the channels are the bound ones; a channel's state is its folder, the bind check's word, the defaults and nothing working", async (t) => {
  const w = await world(t);
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
  assert.deepEqual(source.channels(), [w.channel]);
  assert.deepEqual(await stateOf(source, w.channel, true), {
    folder: w.folder,
    unbound: false,
    state: "usable",
    defaults: { model: "default", effort: "default", mode: "normal" },
    working: [],
    steps: [],
    github: false,
    repository: false,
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
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
  assert.equal((await stateOf(source, w.channel, true))?.unbound, false);
  w.state.unbind(w.channel);
  assert.deepEqual(source.channels(), [w.channel]);
  assert.deepEqual(await stateOf(source, w.channel, false), {
    folder: last,
    unbound: true,
    state: "usable",
    defaults: { model: "default", effort: "default", mode: "normal" },
    working: [],
    steps: [],
    github: false,
    repository: false,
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

test("the folder of a channel is the stored one, read with no check, also one whose folder was removed", async (t) => {
  const w = await world(t);
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
  assert.equal(source.folder("nobody"), undefined);
  w.state.bind(w.channel, w.folder);
  assert.equal(source.folder(w.channel), w.folder);
  w.state.unbind(w.channel);
  assert.equal(source.folder(w.channel), w.folder);
});

test("a channel not bound, or removed while its folder is checked, gives nothing", async (t) => {
  const w = await world(t);
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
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
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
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
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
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
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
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

test("checks asked while one of the channel runs share a single one after it, whose word is told once", async (t) => {
  const w = await world(t);
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
  const answers: ((v: DirectoryUnavailable | null) => void)[] = [];
  w.sessions.unavailable = () => new Promise((resolve) => answers.push(resolve));
  const taken: string[] = [];
  const check = () => source.channel(w.channel, true, (state) => taken.push(state.state));
  const first = check();
  const calls = Array.from({ length: 200 }, check);
  await settledTurn();
  assert.equal(answers.length, 1, "one runs, whatever the number asked for");
  // It saw the folder before what the others were asked for.
  answers[0]?.(null);
  await first;
  await settledTurn();
  assert.equal(answers.length, 2, "one waited for it");
  assert.deepEqual(taken, [], "the overtaken check is not told");
  // One asked for while that one runs waits for its own turn.
  const late = check();
  await settledTurn();
  assert.equal(answers.length, 2);
  answers[1]?.(null);
  await Promise.all(calls);
  await settledTurn();
  assert.deepEqual(taken, [], "overtaken too");
  assert.equal(answers.length, 3);
  answers[2]?.(new DirectoryMissing(w.folder, (text) => `\`${text}\``));
  await late;
  assert.deepEqual(taken, ["missing"]);
  assert.equal((await stateOf(source, w.channel, false))?.state, "missing", "and it is kept");
  assert.equal(answers.length, 3, "nothing waits any more");
});

test("a folder check that never ends is a failed one, and the one that waits for it runs", async (t) => {
  const w = await world(t);
  const clock = new FakeClock();
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
    clock,
  });
  const lines: string[] = [];
  const restore = setWriter((line) => lines.push(line));
  t.after(() => setWriter(restore));
  let asked = 0;
  w.sessions.unavailable = () => (++asked === 1 ? new Promise(() => {}) : Promise.resolve(null));
  const taken: string[] = [];
  const check = () => source.channel(w.channel, true, (state) => taken.push(state.state));
  const calls = [check(), check()];
  await settledTurn();
  assert.equal(asked, 1);
  await clock.advance(RUN_SECONDS);
  assert.equal(asked, 2, "the check that waited starts once the first is given up");
  await Promise.all(calls);
  assert.deepEqual(taken, ["usable"]);
  assert.ok(
    lines.some((line) => /could not check the bound folder.*timed out/.test(line)),
    lines.join("\n"),
  );
});

test("a check waited for reads the folder the channel has by then, and none for a channel gone", async (t) => {
  const w = await world(t);
  const other = join(w.folder, "other");
  mkdirSync(other);
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
  const asked: { folder: string; answer: (v: DirectoryUnavailable | null) => void }[] = [];
  w.sessions.unavailable = (folder) =>
    new Promise((resolve) => asked.push({ folder, answer: resolve }));
  const taken: string[] = [];
  const check = () => source.channel(w.channel, true, (state) => taken.push(state.folder));
  const first = check();
  const waiting = check();
  // A bind asks for its own at once: the running one is of another folder.
  w.state.bind(w.channel, other);
  const bound = check();
  await settledTurn();
  assert.deepEqual(
    asked.map((each) => each.folder),
    [w.folder, other],
  );
  asked[0]?.answer(null);
  await first;
  await settledTurn();
  assert.equal(asked.length, 2, "the one that waits starts after the bind's too");
  asked[1]?.answer(null);
  await bound;
  await settledTurn();
  assert.deepEqual(
    asked.map((each) => each.folder),
    [w.folder, other, other],
  );
  asked[2]?.answer(null);
  await waiting;
  assert.equal(taken.at(-1), other);
  assert.ok(!taken.includes(w.folder));

  const running = check();
  const behind = check();
  await settledTurn();
  w.state.removeChannel(w.channel);
  asked[3]?.answer(null);
  await Promise.all([running, behind]);
  assert.equal(asked.length, 4, "no check of a channel gone");
});

test("a decision with no check asked for, finding a check of the same folder in flight, waits for it instead of starting another", async (t) => {
  const w = await world(t);
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
  const answers: ((v: DirectoryUnavailable | null) => void)[] = [];
  w.sessions.unavailable = () => new Promise((resolve) => answers.push(resolve));
  const taken: string[] = [];
  const rest = () => source.channel(w.channel, false, (state) => taken.push(state.state));
  // A rest after a rest, with nothing cached yet: the first check must not be thrown away by the others.
  const calls = [rest()];
  await settledTurn();
  calls.push(rest());
  await settledTurn();
  calls.push(rest());
  assert.equal(answers.length, 1, "one check runs, whatever the number of rests");
  answers[0]?.(null);
  await Promise.all(calls);
  assert.deepEqual(taken, ["usable", "usable", "usable"], "each rest is told what the check found");
  assert.equal((await stateOf(source, w.channel, false))?.state, "usable", "and it is kept");
  assert.equal(answers.length, 1, "no check after it: the word is cached");
});

test("a check asked for supersedes one in flight: that one, and its waiter, tell nothing", async (t) => {
  const w = await world(t);
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
  const answers: ((v: DirectoryUnavailable | null) => void)[] = [];
  w.sessions.unavailable = () => new Promise((resolve) => answers.push(resolve));
  const taken: string[] = [];
  const take = (state: BotChannelState) => taken.push(`${state.folder}:${state.state}`);
  const resting = source.channel(w.channel, false, take);
  await settledTurn();
  const asking = source.channel(w.channel, true, take);
  answers[0]?.(null);
  await resting;
  await settledTurn();
  assert.equal(answers.length, 2, "the check asked for starts once the other has ended");
  answers[1]?.(new DirectoryMissing(w.folder, (text) => `\`${text}\``));
  await asking;
  assert.deepEqual(taken, [`${w.folder}:missing`]);
});

test("a decision with no check asked for, finding a check of another folder in flight, starts its own", async (t) => {
  const w = await world(t);
  const other = join(w.folder, "other");
  mkdirSync(other);
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
  const asked: { folder: string; answer: (v: DirectoryUnavailable | null) => void }[] = [];
  w.sessions.unavailable = (folder) =>
    new Promise((resolve) => asked.push({ folder, answer: resolve }));
  const taken: string[] = [];
  const take = (state: BotChannelState) => taken.push(`${state.folder}:${state.state}`);
  const first = source.channel(w.channel, false, take);
  await settledTurn();
  w.state.bind(w.channel, other);
  const second = source.channel(w.channel, false, take);
  await settledTurn();
  assert.deepEqual(
    asked.map((a) => a.folder),
    [w.folder, other],
    "the other folder is not waited for",
  );
  asked[1]?.answer(null);
  await second;
  asked[0]?.answer(null);
  await first;
  assert.deepEqual(taken, [`${other}:usable`], "the check of the old folder is overtaken");
});

test("a check that fails, or that has no word for what it found, gives nothing and breaks nothing", async (t) => {
  const w = await world(t);
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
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

test("a thread is working while a background task outlives its prompt, whatever prompts follow; not in the turn that starts it, and not with nothing running", async (t) => {
  const agent = new Background();
  const w = await world(t, { agent });
  const source = botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
  });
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
    effort: null,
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
  assert.deepEqual(
    (await stateOf(source, w.channel, false))?.working,
    [ref.thread],
    "a new prompt is open, and the task goes on",
  );
  plain.release();
  await until(() => !session.busy);
  await settledTurn();
  plain.emit({
    type: "task_ended",
    taskId: "task-1",
    status: "completed",
    summary: "done",
    durationMs: null,
    calls: null,
    callId: null,
    report: null,
    reportSent: false,
    foldNamed: false,
  });
  await settledTurn();
  assert.deepEqual(
    (await stateOf(source, w.channel, false))?.working,
    [ref.thread],
    "the task is over, the turn that reports it is still to come",
  );
  await w.clock.advance(INJECTED_TURN_WAIT);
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
  assert.deepEqual(
    channelPokes()
      .slice(before)
      .map((c) => c.of === "channel" && c.check),
    [true],
    "the session starting asks for a check; the turn changes nothing else the state holds: a prompt is open and nothing works aside",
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
    effort: null,
    background: false,
    parentTaskId: null,
  });
  plain.release();
  await until(() => !session.busy);
  await settledTurn();
  assert.equal(channelPokes().length, mark + 1, "the turn's end with a task running, told once");
  assert.ok(
    channelPokes()
      .slice(before + 1)
      .every((c) => c.of === "channel" && c.channel === w.channel && !c.check),
    "no check asked for by a thread's work",
  );
});

// The GitHub icon's field (GitHub tab visibility design, "When the bot computes it").

const GITHUB = "https://github.com/alice/demo.git";

/** A world whose agent keeps a record of trusted repositories. */
const trusting = (t: TestContext) => world(t, { agent: new WithFolderTrust() });

/** `folder` as a repository the agent trusts, its `origin` being `origin` (none for null). */
function repository(w: AskingWorld, folder: string, origin: string | null): void {
  gitInit(folder);
  if (origin !== null) git(folder, "remote", "add", "origin", origin);
  (w.agent as WithFolderTrust).trusted.add(folder);
}

/** The agent's lookups of a trusted repository, in order, and `during` run at the first. */
function lookups(w: AskingWorld, during: () => void = () => {}): string[] {
  const agent = w.agent as WithFolderTrust;
  const asked: string[] = [];
  const lookup = agent.trustedRepository;
  agent.trustedRepository = async (folder) => {
    asked.push(folder);
    if (asked.length === 1) during();
    return lookup(folder);
  };
  return asked;
}

const sourceOf = (w: AskingWorld, clock?: AskingWorld["clock"]) =>
  botStateSource({
    state: w.state,
    sessions: w.sessions,
    agent: w.agent,
    hosts: HOSTS,
    usage: () => null,
    ...(clock && { clock }),
  });

test("a channel's folder in a trusted repository whose origin is on GitHub tells github true", async (t) => {
  const w = await trusting(t);
  repository(w, w.folder, GITHUB);
  assert.deepEqual(await stateOf(sourceOf(w), w.channel, true), {
    folder: w.folder,
    unbound: false,
    state: "usable",
    defaults: { model: "default", effort: "default", mode: "normal" },
    working: [],
    steps: [],
    github: true,
    repository: false,
  });
});

test("an untrusted repository, another host, no origin and no repository tell github false, and the rest is told", async (t) => {
  const w = await trusting(t);
  const source = sourceOf(w);
  const told = async () => {
    const state = await stateOf(source, w.channel, true);
    assert.equal(state?.state, "usable", "the rest of the state is told");
    return state?.github;
  };
  assert.equal(await told(), false, "not a repository");
  gitInit(w.folder);
  git(w.folder, "remote", "add", "origin", GITHUB);
  assert.equal(await told(), false, "a repository the agent has not trusted");
  const agent = w.agent as WithFolderTrust;
  agent.trusted.add(w.folder);
  assert.equal(await told(), true);
  git(w.folder, "remote", "set-url", "origin", "https://gitlab.com/alice/demo.git");
  assert.equal(await told(), false, "another host");
  git(w.folder, "remote", "remove", "origin");
  assert.equal(await told(), false, "no origin");
});

test("a trusted repository whose origin no module knows, or with none, tells repository true and github false", async (t) => {
  const w = await trusting(t);
  const source = sourceOf(w);
  const told = async () => {
    const state = await stateOf(source, w.channel, true);
    return [state?.github, state?.repository];
  };
  assert.deepEqual(await told(), [false, false], "not a repository");
  gitInit(w.folder);
  const agent = w.agent as WithFolderTrust;
  assert.deepEqual(await told(), [false, false], "a repository the agent has not trusted");
  agent.trusted.add(w.folder);
  assert.deepEqual(await told(), [false, true], "no origin");
  git(w.folder, "remote", "add", "origin", "https://gitlab.com/alice/demo.git");
  assert.deepEqual(await told(), [false, true], "another host");
  git(w.folder, "remote", "set-url", "origin", "/srv/git/demo.git");
  assert.deepEqual(await told(), [false, true], "a path");
  git(w.folder, "remote", "set-url", "origin", GITHUB);
  assert.deepEqual(await told(), [true, false], "GitHub");
});

test("a folder of repositories in subfolders says what each is: github, repository or both", async (t) => {
  const w = await trusting(t);
  const source = sourceOf(w);
  const told = async () => {
    const state = await stateOf(source, w.channel, true);
    return [state?.github, state?.repository];
  };
  repository(w, join(w.folder, "lab"), "https://gitlab.com/alice/demo.git");
  assert.deepEqual(await told(), [false, true], "one of no host");
  repository(w, join(w.folder, "demo"), GITHUB);
  assert.deepEqual(await told(), [true, true], "one of each");
  rmSync(join(w.folder, "lab"), { recursive: true, force: true });
  assert.deepEqual(await told(), [true, false], "one on GitHub");
});

test("after /unbind the state says no repository either", async (t) => {
  const w = await trusting(t);
  repository(w, w.folder, null);
  const source = sourceOf(w);
  assert.equal((await stateOf(source, w.channel, true))?.repository, true);
  w.state.unbind(w.channel);
  const unbound = await stateOf(source, w.channel, false);
  assert.deepEqual([unbound?.unbound, unbound?.repository], [true, false]);
});

test("an agent with no record of trust tells github false, with no git run", async (t) => {
  const w = await world(t);
  gitInit(w.folder);
  git(w.folder, "remote", "add", "origin", GITHUB);
  assert.equal((await stateOf(sourceOf(w), w.channel, true))?.github, false);
});

test("a word that is not usable runs no git: the folder is not looked up at all", async (t) => {
  const w = await trusting(t);
  const gone = join(w.folder, "gone");
  repository(w, gone, GITHUB);
  const asked = lookups(w);
  rmSync(gone, { recursive: true });
  w.state.bind(w.channel, gone);
  const state = await stateOf(sourceOf(w), w.channel, true);
  assert.deepEqual([state?.state, state?.github], ["missing", false]);
  assert.deepEqual(asked, []);
});

test("a session starting in the channel asks for a check: trusting the repository after the bind brings the icon at the next start", async (t) => {
  const w = await trusting(t);
  gitInit(w.folder);
  git(w.folder, "remote", "add", "origin", GITHUB);
  const source = sourceOf(w);
  const channelPokes = () => w.chat.botStates.filter((c) => c.of === "channel");
  assert.equal((await stateOf(source, w.channel, true))?.github, false, "an untrusted folder");
  (w.agent as WithFolderTrust).trusted.add(w.folder);
  assert.equal((await stateOf(source, w.channel, false))?.github, false, "kept until a check");
  const before = channelPokes().length;
  const { session } = w.thread();
  await session.ensureConnected();
  const asked = channelPokes().slice(before);
  assert.deepEqual(
    asked.map((c) => c.of === "channel" && [c.channel, c.check]),
    [[w.channel, true]],
    "a start asks for a check of the channel's folder",
  );
  await session.ensureConnected();
  assert.equal(
    channelPokes().length,
    before + 1,
    "a connected session starts nothing: once per start",
  );
  assert.equal(
    (await stateOf(source, w.channel, true))?.github,
    true,
    "the check that start asked for finds the trust",
  );
});

test("a folder a check has found stays found: a decision with no check asked for reuses github, and a check asks again", async (t) => {
  const w = await trusting(t);
  repository(w, w.folder, GITHUB);
  const asked = lookups(w);
  const source = sourceOf(w);
  assert.equal((await stateOf(source, w.channel, true))?.github, true);
  git(w.folder, "remote", "remove", "origin");
  assert.equal((await stateOf(source, w.channel, false))?.github, true, "kept with the word");
  assert.equal(asked.length, 1);
  assert.equal((await stateOf(source, w.channel, true))?.github, false, "a check reads it again");
  assert.equal(asked.length, 2);
});

test("a bind that lands during the git run makes the check run again: the state names the new folder's github", async (t) => {
  const w = await trusting(t);
  const other = join(w.folder, "other");
  repository(w, w.folder, GITHUB);
  repository(w, other, null);
  const asked = lookups(w, () => w.state.bind(w.channel, other));
  const taken: BotChannelState[] = [];
  await sourceOf(w).channel(w.channel, true, (state) => taken.push(state));
  assert.deepEqual(asked, [w.folder, other]);
  assert.equal(taken.length, 1);
  assert.deepEqual([taken[0]?.folder, taken[0]?.github], [other, false]);
});

test("after /unbind the cached check is reused and github is false; the /bind after it checks again", async (t) => {
  const w = await trusting(t);
  repository(w, w.folder, GITHUB);
  const asked = lookups(w);
  const source = sourceOf(w);
  assert.equal((await stateOf(source, w.channel, true))?.github, true);
  w.state.unbind(w.channel);
  const unbound = await stateOf(source, w.channel, false);
  assert.deepEqual([unbound?.unbound, unbound?.github], [true, false]);
  assert.equal(asked.length, 1, "no new check after /unbind: the cached check is reused");
  assert.equal(
    (await stateOf(source, w.channel, true))?.github,
    false,
    "a check of a removed folder",
  );
  assert.equal(asked.length, 1, "runs no git: the channel has no folder");
  w.state.bind(w.channel, w.folder);
  assert.equal((await stateOf(source, w.channel, true))?.github, true, "a /bind asks for a check");
  assert.equal(asked.length, 2);
});

test("an /unbind that lands during the git run is told with github false", async (t) => {
  const w = await trusting(t);
  repository(w, w.folder, GITHUB);
  lookups(w, () => w.state.unbind(w.channel));
  const taken: BotChannelState[] = [];
  await sourceOf(w).channel(w.channel, true, (state) => taken.push(state));
  assert.equal(taken.length, 1);
  assert.deepEqual([taken[0]?.unbound, taken[0]?.github], [true, false]);
});

/** `git` for `PATH` that waits for ever on `remote` (the time limit kills it), the real one otherwise; the marker file shows it began. */
function hangingRemote(t: TestContext): string {
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const dir = mkdtempSync(join(tmpdir(), "pardner-test-slow-git-"));
  const marker = join(dir, "remote-started");
  writeFileSync(
    join(dir, "git"),
    `#!/bin/sh\nfor a in "$@"; do [ "$a" = remote ] && { : > ${marker}; exec sleep 600; }; done\nexec ${real} "$@"\n`,
  );
  chmodSync(join(dir, "git"), 0o755);
  const earlier = process.env.PATH;
  process.env.PATH = `${dir}:${earlier}`;
  t.after(() => {
    process.env.PATH = earlier;
    rmSync(dir, { recursive: true, force: true });
  });
  return marker;
}

test("a git that hangs holds the kind 8 for the 20 seconds it has, then github is false and the rest is told, one warning with no content", async (t) => {
  const w = await trusting(t);
  repository(w, w.folder, GITHUB);
  const marker = hangingRemote(t);
  const lines: string[] = [];
  const restore = setWriter((line) => lines.push(line));
  t.after(() => setWriter(restore));
  const taken: BotChannelState[] = [];
  const pending = sourceOf(w, w.clock).channel(w.channel, true, (state) => taken.push(state));
  const deadline = Date.now() + 10_000;
  while (!existsSync(marker)) {
    assert.ok(Date.now() < deadline, "git remote started");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await settledTurn();
  assert.equal(taken.length, 0, "the kind 8 waits for the check");
  await w.clock.advance(20);
  await pending;
  assert.deepEqual([taken[0]?.state, taken[0]?.github], ["usable", false]);
  assert.equal(
    lines.filter((l) => /could not read the origin/.test(l)).length,
    1,
    lines.join("\n"),
  );
  assert.ok(
    lines.every((l) => !l.includes(GITHUB) && !l.includes(w.folder)),
    lines.join("\n"),
  );
});

test("a lookup that throws logs its class under the bot-state logger, and a git that cannot be run is a failed read, never a repository with no host", async (t) => {
  const w = await trusting(t);
  repository(w, w.folder, GITHUB);
  const lines: string[] = [];
  const restore = setWriter((line) => lines.push(line));
  t.after(() => setWriter(restore));
  const agent = w.agent as WithFolderTrust;
  const lookup = agent.trustedRepository;
  agent.trustedRepository = async () => {
    throw new Error("the words of the failure");
  };
  const source = sourceOf(w);
  const thrown = await stateOf(source, w.channel, true);
  assert.deepEqual([thrown?.state, thrown?.github], ["usable", false]);
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(
    lines[0] ?? "",
    /pardner\.core\.bot-state: could not tell whether the folder is trusted/,
  );
  agent.trustedRepository = lookup;
  const earlier = process.env.PATH;
  process.env.PATH = join(w.folder, "no-git-here");
  t.after(() => {
    process.env.PATH = earlier;
  });
  const unrun = await stateOf(source, w.channel, true);
  process.env.PATH = earlier;
  assert.deepEqual([unrun?.state, unrun?.github, unrun?.repository], ["usable", false, false]);
  assert.equal(lines.length, 2, lines.join("\n"));
  assert.match(lines[1] ?? "", /could not read the origin: OriginUnread/);
  assert.ok(
    lines.every((l) => !l.includes("the words of the failure")),
    "the class alone",
  );
});

test("hasGithubRemote never throws: an agent whose record cannot be asked says false and logs its class", async (t) => {
  const lines: string[] = [];
  const restore = setWriter((line) => lines.push(line));
  t.after(() => setWriter(restore));
  const agent = {
    get capabilities(): never {
      throw new TypeError("the words of the failure");
    },
  } as unknown as WithFolderTrust;
  assert.equal(
    await hasGithubRemote({ agent }, "/anywhere", getLogger("pardner.test.caller")),
    false,
  );
  assert.ok(
    lines.some((l) => /pardner\.test\.caller: .*TypeError/.test(l)),
    "under the caller's logger",
  );
  assert.ok(lines.every((l) => !l.includes("the words of the failure")));
});
