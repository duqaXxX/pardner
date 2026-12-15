/**
 * Whether the agent holds a valid login, told to the chat (login-expired warning design, M1 and
 * M3): the two signs that set it, the order of its calls, and the usage read that clears it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentAccount } from "../../src/agent/seam.ts";
import { LoginState } from "../../src/core/login-state.ts";
import { UsageCache } from "../../src/core/turn-end.ts";
import { authFail, fail, PlainAgent, say } from "../support/plain-agent.ts";
import { MessagesWorld } from "./flows/messages-world.ts";

const ACCOUNT: AgentAccount = { name: "alice@example.com", plan: "Pro" };

/** A login state over a chat that records its calls, and a usage cache the test reads through. */
function unit() {
  const told: (string | null)[] = [];
  let reads = 0;
  let named: AgentAccount | null = null;
  let limits = true;
  let now = 1_000;
  const usage = new UsageCache(
    async () => {
      reads += 1;
      return {
        session: limits ? { percent: 10, resetsAt: null } : null,
        week: null,
        account: named,
      };
    },
    { now: () => now },
  );
  const login = new LoginState(
    {
      agentAccount: (account) =>
        told.push(account === null ? "account:null" : `account:${account.name}`),
      agentLogin: (state) => told.push(`login:${state}`),
    },
    () => usage,
  );
  return {
    login,
    usage,
    told,
    reads: () => reads,
    name: (account: AgentAccount | null) => {
      named = account;
    },
    /** Whether the next read carries a limit: a login that died reads none. */
    limit: (carried: boolean) => {
      limits = carried;
    },
    tick: () => {
      now += 1;
    },
  };
}

test("a read that names an account tells the chat the account alone", () => {
  const u = unit();
  u.login.reported({ account: ACCOUNT });
  assert.deepEqual(u.told, ["account:alice@example.com"]);
});

test("a read that says signedOut tells the account, then the login, in that order", () => {
  const u = unit();
  u.login.reported({ account: null, signedOut: true });
  assert.deepEqual(u.told, ["account:null", "login:signedOut"]);
});

test("a failed authentication tells the login alone", () => {
  const u = unit();
  u.login.authenticationFailed();
  assert.deepEqual(u.told, ["login:signedOut"]);
});

test("a failed turn asks the next turn for a new usage read only while the state is set", async () => {
  const u = unit();
  await u.usage.refreshIfStale();
  u.login.turnFailed();
  await u.usage.refreshIfStale();
  assert.equal(u.reads(), 1, "not set: the cache is fresh");
  u.login.authenticationFailed();
  u.login.turnFailed();
  await u.usage.refreshIfStale();
  assert.equal(u.reads(), 2, "set: the cache was invalidated");
});

test("a usage read that names an account ends the state, and the chat is told the account once", async () => {
  const u = unit();
  u.login.authenticationFailed();
  u.told.length = 0;
  u.tick();
  u.name(ACCOUNT);
  await u.usage.refreshIfStale();
  u.login.usageRead();
  u.login.usageRead();
  assert.deepEqual(u.told, ["account:alice@example.com"]);
  u.login.turnFailed();
  await u.usage.refreshIfStale();
  assert.equal(u.reads(), 1, "the state is clear: a failed turn invalidates nothing");
});

test("a usage read that names an account ends the state even when it carries no limit", async () => {
  const u = unit();
  u.login.authenticationFailed();
  u.told.length = 0;
  u.tick();
  u.name(ACCOUNT);
  u.limit(false);
  await u.usage.refreshIfStale();
  u.login.usageRead();
  assert.deepEqual(
    u.told,
    ["account:alice@example.com"],
    "the text of `/usage` may not parse: it must not keep the warning",
  );
});

test("a session start that names an account while the state is set tells the chat nothing", () => {
  const u = unit();
  u.login.authenticationFailed();
  u.told.length = 0;
  u.login.reported({ account: ACCOUNT });
  assert.deepEqual(u.told, [], "a login that died can still name its account");
  u.login.reported({ account: null, signedOut: true });
  assert.deepEqual(u.told, ["account:null", "login:signedOut"]);
});

test("a usage read that names none never tells the chat, and the state stays", async () => {
  const u = unit();
  u.login.authenticationFailed();
  u.told.length = 0;
  u.tick();
  await u.usage.refreshIfStale();
  u.login.usageRead();
  assert.deepEqual(u.told, [], "never `agentAccount(null)`: it would clear what a failure set");
  u.login.turnFailed();
  await u.usage.refreshIfStale();
  assert.equal(u.reads(), 2);
});

test("the read the state was set on, told again by a cost, does not end it", async () => {
  const u = unit();
  u.name(ACCOUNT);
  await u.usage.refreshIfStale();
  u.login.authenticationFailed();
  u.told.length = 0;
  // `noteCost` calls the cache's `changed` with the same limits: no read of the login of the moment.
  u.login.usageRead();
  assert.deepEqual(u.told, []);
});

test("a session start that reads signedOut tells the chat the account, then the login", async (t) => {
  const world = await MessagesWorld.make(t, { agent: new PlainAgent({ signedOut: true }) });
  const ref = await world.opened();
  await world.says("hello", ref.thread);
  await world.settle();
  assert.deepEqual(world.chat.told.slice(0, 2), ["account", "login"]);
  assert.deepEqual(world.chat.accounts[0], null);
  assert.deepEqual(world.chat.logins, ["signedOut"]);
});

test("a session start that reads a login tells no login state", async (t) => {
  const world = await MessagesWorld.make(t, { agent: new PlainAgent({ account: ACCOUNT }) });
  const ref = await world.opened();
  await world.says("hello", ref.thread);
  await world.settle();
  assert.deepEqual(world.chat.logins, []);
});

test("an agent_error of kind authentication tells the chat the login; one of another kind does not", async (t) => {
  const world = await MessagesWorld.make(t, {
    agent: new PlainAgent({
      turns: [[say("ok")], [fail("overloaded")], [authFail("login failed")]],
    }),
  });
  const ref = await world.opened();
  await world.says("first", ref.thread);
  await world.settle();
  assert.deepEqual(world.chat.logins, [], "another kind of failure says nothing of the login");
  await world.says("second", ref.thread);
  await world.settle();
  assert.deepEqual(world.chat.logins, ["signedOut"]);
});

test("a failed turn while the state is set invalidates the usage cache; one before it does not", async (t) => {
  const world = await MessagesWorld.make(t, {
    agent: new PlainAgent({
      turns: [[say("ok")], [fail("overloaded")], [authFail("login failed")]],
    }),
  });
  const ref = await world.opened();
  await world.usage.refreshIfStale();
  assert.equal(world.usageReads, 1);
  await world.says("first", ref.thread);
  await world.settle();
  await world.usage.refreshIfStale();
  assert.equal(world.usageReads, 1, "a failure with no login sign: the cache stays fresh");
  await world.says("second", ref.thread);
  await world.settle();
  await world.usage.refreshIfStale();
  assert.equal(world.usageReads, 2, "the authentication failure set the state and the turn failed");
});
