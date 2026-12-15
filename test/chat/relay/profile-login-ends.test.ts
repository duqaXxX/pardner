/**
 * The date the agent's login ends in the bot's profile (login-end notice design, 3.3): the writer
 * keeps it across the account reports a restart, a session connect and the model watch make, and
 * writes it only on the account whose name the read gave, on a real relay in a child process.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelInfo } from "../../../src/agent/seam.ts";
import { KIND_PROFILE } from "../../../src/protocol/messages.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { botOn, rig, stepClock, waiting } from "./relay-rig.ts";

const ALICE = { name: "alice@example.com", plan: "Max" };
const BOB = { name: "bob@example.com", plan: "Pro" };
const ENDS = 1_797_351_599_863;
const LATER = ENDS + 30 * 86_400_000;
const INTERVAL = 60_000;
const MODEL: ModelInfo = {
  value: "default",
  isDefault: true,
  resolvedModel: null,
  displayName: "Default",
  description: null,
  supportsEffort: false,
  supportedEffortLevels: [],
};

type Account = { name: string; plan: string | null; login?: string; loginEndsAt?: number };
type Profile = { account?: Account; models?: unknown[] };

/** The profiles the relay holds, in its order. */
async function profiles(r: Awaited<ReturnType<typeof rig>>): Promise<Profile[]> {
  const held = await r.held();
  return held.messages.filter((m) => m.kind === KIND_PROFILE).map((m) => r.body(m) as Profile);
}

type Bot = ReturnType<typeof botOn>;

/** Starts a bot, tells its profile what the session start read before the first rest, waits for it. */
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

/** A run that wrote alice's profile with her date; its bot is stopped. */
async function firstRun(r: Awaited<ReturnType<typeof rig>>, time: ReturnType<typeof stepClock>) {
  const b = await started(r, time, (p) => {
    p.account(ALICE);
    p.loginEnds(ALICE.name, ENDS);
  });
  await b.until(async () => (await profiles(r)).length === 1);
  assert.deepEqual((await profiles(r))[0]?.account, { ...ALICE, loginEndsAt: ENDS });
  await b.stop();
}

test("the account and its date are written together", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  try {
    await firstRun(r, time);
  } finally {
    await r.stop();
  }
});

// Ledger row 1: a restart on day -3, then the model watch's report. The account is the same, and
// a profile without the date would end the notice at the moment it matters.
test(
  "a restart that names the same account keeps the date, in the report and in the models write",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    try {
      await firstRun(r, time);
      const b = await started(r, time, (p) => p.account(ALICE));
      try {
        await waiting();
        assert.equal((await profiles(r)).length, 1, "the same profile: nothing is written");
        // The models list is a change of its own: the profile it writes still carries the date.
        time.advance(INTERVAL);
        b.profile?.models([MODEL]);
        await b.until(async () => (await profiles(r)).length === 2);
        const written = (await profiles(r))[1];
        assert.deepEqual(written?.account, { ...ALICE, loginEndsAt: ENDS });
        assert.equal(written?.models?.length, 1);
      } finally {
        await b.stop();
      }
    } finally {
      await r.stop();
    }
  },
);

test("two session connects and a read whose /usage failed keep the date", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  try {
    await firstRun(r, time);
    const b = await started(r, time, (p) => {
      p.account(ALICE);
      p.loginEnds(ALICE.name, undefined);
    });
    try {
      time.advance(INTERVAL);
      b.profile?.account(ALICE);
      time.advance(INTERVAL);
      b.profile?.account({ ...ALICE });
      b.profile?.loginEnds(ALICE.name, undefined);
      await waiting();
      assert.equal((await profiles(r)).length, 1, "nothing differs from the stored profile");
      b.profile?.models([MODEL]);
      await b.until(async () => (await profiles(r)).length === 2);
      assert.equal((await profiles(r))[1]?.account?.loginEndsAt, ENDS);
    } finally {
      await b.stop();
    }
  } finally {
    await r.stop();
  }
});

test(
  "a usage read with a date that moved writes the new one; with none, drops it",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    try {
      await firstRun(r, time);
      const b = await started(r, time, (p) => p.account(ALICE));
      try {
        time.advance(INTERVAL);
        b.profile?.loginEnds(ALICE.name, LATER); // a renewed login
        await b.until(async () => (await profiles(r)).length === 2);
        assert.equal((await profiles(r))[1]?.account?.loginEndsAt, LATER);
        time.advance(INTERVAL);
        b.profile?.loginEnds(ALICE.name, null); // the result carried none
        await b.until(async () => (await profiles(r)).length === 3);
        assert.deepEqual((await profiles(r))[2]?.account, ALICE);
      } finally {
        await b.stop();
      }
    } finally {
      await r.stop();
    }
  },
);

// Ledger rows 13 and 16, the restart sequence: alice's date is in the profile, the owner ran
// `/login` as bob, the bot restarts and the model watch names bob before any usage read.
test("alice's date never lands on bob across a restart", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  try {
    await firstRun(r, time);
    const b = await started(r, time, (p) => p.account(BOB));
    try {
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1]?.account, BOB);
      // Bob's own read then writes bob's date.
      time.advance(INTERVAL);
      b.profile?.loginEnds(BOB.name, LATER);
      await b.until(async () => (await profiles(r)).length === 3);
      assert.deepEqual((await profiles(r))[2]?.account, { ...BOB, loginEndsAt: LATER });
    } finally {
      await b.stop();
    }
  } finally {
    await r.stop();
  }
});

test("alice's date never lands on bob in a run", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  const b = await started(r, time, (p) => {
    p.account(ALICE);
    p.loginEnds(ALICE.name, ENDS);
  });
  try {
    await b.until(async () => (await profiles(r)).length === 1);
    time.advance(INTERVAL);
    // `/login` as bob on the bot's machine; a session connects while the cache is fresh.
    b.profile?.account(BOB);
    await b.until(async () => (await profiles(r)).length === 2);
    assert.deepEqual((await profiles(r))[1]?.account, BOB);
  } finally {
    await b.stop();
    await r.stop();
  }
});

// Bob's read lands before bob's session reports: the names are compared when the profile is
// decided, so the date is not lost until the next read.
test("a usage read that comes before its account's report is written with it", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  try {
    await firstRun(r, time);
    const b = await started(r, time, (p) => {
      p.loginEnds(BOB.name, LATER);
      p.account(BOB);
    });
    try {
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1]?.account, { ...BOB, loginEndsAt: LATER });
    } finally {
      await b.stop();
    }
  } finally {
    await r.stop();
  }
});

// Row 14: a date the codec refuses costs the date alone, never the account, the plan or the models.
test("a date the codec refuses drops only the date", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  const b = await started(r, time, (p) => {
    p.account(ALICE);
    p.models([MODEL]);
    p.loginEnds(ALICE.name, -1);
  });
  try {
    await b.until(async () => (await profiles(r)).length === 1);
    const written = (await profiles(r))[0];
    assert.deepEqual(written?.account, ALICE);
    assert.equal(written?.models?.length, 1);
  } finally {
    await b.stop();
    await r.stop();
  }
});

test("a signed-out account carries its date", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  try {
    await firstRun(r, time);
    const b = await started(r, time, (p) => {
      p.account(ALICE);
      p.login("signedOut");
    });
    try {
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1]?.account, {
        ...ALICE,
        login: "signed-out",
        loginEndsAt: ENDS,
      });
    } finally {
      await b.stop();
    }
  } finally {
    await r.stop();
  }
});

test("a read that names no account hands the writer nothing", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  try {
    await firstRun(r, time);
    const b = await started(r, time, (p) => {
      p.account(ALICE);
      p.loginEnds(null, LATER);
    });
    try {
      await waiting();
      assert.equal((await profiles(r)).length, 1);
    } finally {
      await b.stop();
    }
  } finally {
    await r.stop();
  }
});
