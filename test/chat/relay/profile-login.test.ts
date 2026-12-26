/**
 * The login's state in the bot's profile (login-expired warning design, M1 and M2): the writer
 * carries the account the bot last named and marks it `login: "signed-out"` while the agent holds
 * no valid login, across the runs of a bot, on a real relay in a child process.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { KIND_PROFILE } from "../../../src/protocol/kinds.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { botOn, rig, settled, stepClock } from "./relay-rig.ts";

const ACCOUNT = { name: "alice@example.com", plan: "Max" };
const SIGNED_OUT = { ...ACCOUNT, login: "signed-out" };
const BOB = { name: "bob@example.com", plan: null };
const INTERVAL = 60_000;

type Account = { name: string; plan: string | null; login?: string };

/** The accounts of the profiles the relay holds, in its order: `undefined` for a profile with none. */
async function accounts(r: Awaited<ReturnType<typeof rig>>): Promise<(Account | undefined)[]> {
  const held = await r.held();
  return held.messages
    .filter((m) => m.kind === KIND_PROFILE)
    .map((m) => (r.body(m) as { account?: Account }).account);
}

type Bot = ReturnType<typeof botOn>;

/**
 * Starts a bot of the rig, tells its profile what the session start read before the first rest (as
 * the connect does), and waits for that rest, with the clock of the minute's interval.
 */
async function started(
  r: Awaited<ReturnType<typeof rig>>,
  clock: ReturnType<typeof stepClock>,
  read: (profile: NonNullable<Bot["profile"]>) => void,
) {
  const b = botOn(r, { profile: { name: "mini" }, profileClock: clock.clock });
  b.connection.start();
  read(b.profile as NonNullable<Bot["profile"]>);
  await b.rested();
  return b;
}

test(
  "run A names an account, run B starts on the dead login and misses signedOut, run C's failed turn still carries A's account",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let b = await started(r, time, (p) => p.account(ACCOUNT));
    try {
      await b.until(async () => (await accounts(r)).length === 1);
      assert.deepEqual(await accounts(r), [ACCOUNT]);
      await b.stop();

      // Run B: the read gives no account and no signedOut, so the profile it writes has no account.
      b = await started(r, time, (p) => p.account(null));
      await b.until(async () => (await accounts(r)).length === 2);
      assert.deepEqual(await accounts(r), [ACCOUNT, undefined]);
      await b.stop();

      // Run C: its read gives none either (nothing to write: B's profile says the same), and the
      // failed turn that follows marks the login.
      b = await started(r, time, (p) => p.account(null));
      await settled(r, b);
      assert.equal((await accounts(r)).length, 2);
      b.profile?.login("signedOut");
      await b.until(async () => (await accounts(r)).length === 3);
      assert.deepEqual(await accounts(r), [ACCOUNT, undefined, SIGNED_OUT]);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a restart whose read says signedOut carries the account; the mark is never doubled; a later named read clears it",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let b = await started(r, time, (p) => p.account(ACCOUNT));
    try {
      await b.until(async () => (await accounts(r)).length === 1);
      await b.stop();

      // The restart reads no account and signedOut, in one tick: one write.
      b = await started(r, time, (p) => {
        p.account(null);
        p.login("signedOut");
      });
      await b.until(async () => (await accounts(r)).length === 2);
      await settled(r, b);
      assert.deepEqual(await accounts(r), [ACCOUNT, SIGNED_OUT]);

      // The mark again, a minute later: what it would write is what it wrote.
      time.advance(INTERVAL);
      b.profile?.login("signedOut");
      await settled(r, b);
      assert.deepEqual(await accounts(r), [ACCOUNT, SIGNED_OUT], "nothing new to write");
      await b.stop();

      // A run that finds a profile already marked carries it as it is: the mark once.
      b = await started(r, time, (p) => {
        p.account(null);
        p.login("signedOut");
      });
      await settled(r, b);
      assert.equal((await accounts(r)).length, 2, "the same profile as the newest");

      // A read that names an account clears the mark.
      b.profile?.account(ACCOUNT);
      await b.until(async () => (await accounts(r)).length === 3);
      assert.deepEqual(await accounts(r), [ACCOUNT, SIGNED_OUT, ACCOUNT]);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "account() then login() in one tick writes once, with this run's account; a bot that never named one writes none",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const b = await started(r, time, (p) => p.account(ACCOUNT));
    try {
      await b.until(async () => (await accounts(r)).length === 1);
      time.advance(INTERVAL);
      // Another login in this run, signed out in the same tick: the run's account, not an older one.
      b.profile?.account(BOB);
      b.profile?.login("signedOut");
      await b.until(async () => (await accounts(r)).length === 2);
      await settled(r, b);
      assert.deepEqual(await accounts(r), [ACCOUNT, { ...BOB, login: "signed-out" }]);
      await b.stop();
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("a bot that never named an account writes none, signed out or not", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  const b = await started(r, time, (p) => {
    p.account(null);
    p.login("signedOut");
  });
  try {
    await b.until(async () => (await accounts(r)).length === 1);
    await settled(r, b);
    assert.deepEqual(await accounts(r), [undefined]);
  } finally {
    await b.stop();
    await r.stop();
  }
});
