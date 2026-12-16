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
  // Every call in order, the login's end included; `told` leaves that out, as the older tests read it.
  const all: (string | null)[] = [];
  let reads = 0;
  let named: AgentAccount | null = null;
  let ends: number | null | undefined;
  let limits = true;
  let failing = false;
  let now = 1_000;
  const usage = new UsageCache(
    async () => {
      reads += 1;
      if (failing) throw new Error("no answer");
      return {
        session: limits ? { percent: 10, resetsAt: null } : null,
        week: null,
        account: named,
        ...(ends === undefined ? {} : { loginEndsAt: ends }),
      };
    },
    { now: () => now, warn: () => {} },
  );
  const login = new LoginState(
    {
      agentAccount: (account) => {
        const line = account === null ? "account:null" : `account:${account.name}`;
        told.push(line);
        all.push(line);
      },
      agentLogin: (state) => {
        told.push(`login:${state}`);
        all.push(`login:${state}`);
      },
      agentLoginEnds: (account, at) => all.push(`ends:${account}:${at}`),
    },
    () => usage,
  );
  return {
    login,
    usage,
    told,
    all,
    reads: () => reads,
    /** Whether the next read fails. */
    fails: (failed: boolean) => {
      failing = failed;
    },
    name: (account: AgentAccount | null) => {
      named = account;
    },
    /** The date the next read carries: `undefined` when its `/usage` run failed. */
    ends: (at: number | null | undefined) => {
      ends = at;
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

test("a read the owner asks for on the dead login does not keep the next turn from reading the new one", async () => {
  for (const dead of ["the read fails", "the read names no account"] as const) {
    const u = unit();
    u.name(ACCOUNT);
    await u.usage.refreshIfStale();
    u.login.authenticationFailed();
    u.login.turnFailed();
    u.told.length = 0;
    u.tick();
    if (dead === "the read fails") u.fails(true);
    else u.name(null);
    await u.usage.readNow(() => false);
    u.login.usageRead();
    assert.equal(u.reads(), 2, dead);
    assert.deepEqual(u.told, [], dead);
    // The owner logs in again, and the next turn starts.
    u.fails(false);
    u.name(ACCOUNT);
    u.tick();
    await u.usage.refreshIfStale();
    u.login.usageRead();
    assert.equal(u.reads(), 3, dead);
    assert.deepEqual(u.told, ["account:alice@example.com"], dead);
  }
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

// Login-end notice design, 3.3 (ledger rows 12 and 6): the date goes to the chat on every usage
// read that is newer than the last one handed on, whether or not the state was set.
const ENDS = 1_797_351_599_863;

test("a usage read on a signed-in bot hands the chat the account's name and the date", async () => {
  const u = unit();
  u.name(ACCOUNT);
  u.ends(ENDS);
  await u.usage.refreshIfStale();
  u.login.usageRead();
  assert.deepEqual(u.all, [`ends:alice@example.com:${ENDS}`]);
});

test("the same read handed twice reaches the chat once", async () => {
  const u = unit();
  u.name(ACCOUNT);
  u.ends(ENDS);
  await u.usage.refreshIfStale();
  u.login.usageRead();
  u.login.usageRead();
  u.usage.noteCost(1); // a cost noted on the old read tells the chat again: no news
  u.login.usageRead();
  assert.equal(u.all.length, 1);
  u.tick();
  u.usage.invalidate();
  u.ends(ENDS + 1);
  await u.usage.refreshIfStale();
  u.login.usageRead();
  assert.deepEqual(u.all, [`ends:alice@example.com:${ENDS}`, `ends:alice@example.com:${ENDS + 1}`]);
});

test("the step from signed out to signed in tells the account, then the date, in one tick", async () => {
  const u = unit();
  u.login.authenticationFailed();
  u.all.length = 0;
  u.tick();
  u.name(ACCOUNT);
  u.ends(ENDS);
  await u.usage.refreshIfStale();
  u.login.usageRead();
  assert.deepEqual(u.all, ["account:alice@example.com", `ends:alice@example.com:${ENDS}`]);
});

// Ledger row 12: a call inside the signed-out branch never runs for a bot that is signed in.
test("a read that arrives while the state is set still hands the date, and the state stays", async () => {
  const u = unit();
  u.login.authenticationFailed();
  u.all.length = 0;
  u.tick();
  u.ends(ENDS); // a read that names no account: the state stays set
  await u.usage.refreshIfStale();
  u.login.usageRead();
  assert.deepEqual(u.all, [`ends:null:${ENDS}`]);
  u.login.turnFailed();
  await u.usage.refreshIfStale();
  assert.equal(u.reads(), 2, "still set: a failed turn invalidated the cache");
});

test("no read hands the chat nothing", () => {
  const u = unit();
  u.login.usageRead();
  assert.deepEqual(u.all, []);
});

test("a read whose date is not known hands the chat undefined, never null", async () => {
  const u = unit();
  u.name(ACCOUNT);
  await u.usage.refreshIfStale();
  u.login.usageRead();
  assert.deepEqual(u.all, ["ends:alice@example.com:undefined"]);
});

test("a read with no date at all hands the chat null", async () => {
  const u = unit();
  u.name(ACCOUNT);
  u.ends(null);
  await u.usage.refreshIfStale();
  u.login.usageRead();
  assert.deepEqual(u.all, ["ends:alice@example.com:null"]);
});
