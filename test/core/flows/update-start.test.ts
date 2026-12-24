/**
 * The decision of an update, apart from the install that follows (`PardnerFlow.start`): each
 * outcome is a value with the sentence the owner reads, a refusal changes nothing, and the answer
 * comes before the install ends. The click's own words are in `update.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { restartQuestion } from "../../../src/core/flows/restart-question.ts";
import { Talk } from "../../../src/core/flows/talk.ts";
import { updating } from "../../../src/core/flows/update.ts";
import * as texts from "../../../src/core/texts.ts";
import { COPY, FAKE_BY_HAND, FakeUpdatesHost } from "../../support/updates.ts";
import { MessagesWorld, PLAIN_NAMES } from "./messages-world.ts";

const { fill, named } = texts;
const VERSION = "0.3.1";

/** A world over `host`, with a flow of its own to call `start` on. */
async function started(t: Parameters<typeof MessagesWorld.make>[0], host = new FakeUpdatesHost()) {
  const world = await MessagesWorld.make(t, { host });
  const updates = world.updates as NonNullable<typeof world.updates>;
  const talk = new Talk(world.deps);
  const flow = updating(world.deps, updates, talk, restartQuestion(world.deps, talk));
  return { world, host, updates, flow };
}

/** What a refusal leaves behind: nothing installed, the claim let go, no start blocked, no lock held. */
function untouched(world: MessagesWorld, host: FakeUpdatesHost) {
  assert.deepEqual(host.installs, []);
  assert.equal(host.heldLocks, 0);
  assert.equal(world.sessions.startsBlocked, false);
}

test("started: the answer comes while npm still runs, then the install goes on to the restart", async (t) => {
  const { world, host, updates, flow } = await started(t);
  let release: () => void = () => {};
  host.hold = new Promise((resolve) => {
    release = resolve;
  });
  const decision = await flow.start(VERSION);
  assert.deepEqual(decision, {
    kind: "started",
    version: VERSION,
    text: fill(texts.UPDATE_INSTALLING, { latest: VERSION }),
  });
  assert.deepEqual(host.installs, [{ copy: COPY, version: VERSION }], "npm was asked");
  assert.equal(updates.phase.kind, "installing");
  assert.ok(!host.calls.includes("restart"), "the install had not ended");
  assert.equal(updates.working, true, "the drain waits for it");
  release();
  await updates.settled(new AbortController().signal);
  assert.equal(updates.phase.kind, "restarting");
  assert.deepEqual(host.calls.slice(-3), ["restartOthers", "restart", "unlock"]);
  assert.equal(host.heldLocks, 0);
  assert.equal(world.sessions.startsBlocked, true, "no agent starts before the exit");
  assert.deepEqual(world.chat.lists(), [], "no offer was written or rewritten");
});

test("a newer version since the one asked is named in the sentence of the start", async (t) => {
  const host = new FakeUpdatesHost();
  const { updates, flow } = await started(t, host);
  await updates.check();
  host.newest = { version: "0.3.2" };
  await updates.check();
  const decision = await flow.start(VERSION);
  assert.equal(decision.kind, "started");
  assert.equal(decision.text, fill(texts.UPDATE_NEWER_SINCE, { latest: VERSION, newer: "0.3.2" }));
  await updates.settled(new AbortController().signal);
});

test("under-way: a second start while one installs is refused with the version of the first", async (t) => {
  const { host, updates, flow } = await started(t);
  let release: () => void = () => {};
  host.hold = new Promise((resolve) => {
    release = resolve;
  });
  await flow.start(VERSION);
  const second = await flow.start(VERSION);
  assert.deepEqual(second, {
    kind: "refused",
    why: "under-way",
    text: fill(texts.UPDATE_UNDER_WAY, { version: VERSION }),
  });
  assert.equal(host.installs.length, 1);
  release();
  await updates.settled(new AbortController().signal);
  const third = await flow.start(VERSION);
  assert.equal(third.kind === "refused" && third.why, "under-way", "restarting counts too");
});

test("draining: a daemon that is stopping installs nothing and takes no lock", async (t) => {
  const { world, host, updates, flow } = await started(t);
  await world.sessions.drain(AbortSignal.abort());
  assert.deepEqual(await flow.start(VERSION), {
    kind: "refused",
    why: "draining",
    text: texts.UPDATE_DRAINING,
  });
  untouched(world, host);
  assert.ok(!host.calls.includes("lock"));
  assert.equal(updates.phase.kind, "idle");
});

test("draining: a stop that cancelled the install before npm starts is the same refusal, and lets the claim go", async (t) => {
  const { world, host, updates, flow } = await started(t);
  const updatable = host.updatable.bind(host);
  host.updatable = async (signal) => {
    const found = await updatable(signal);
    void updates.cancelInstall();
    return found;
  };
  const decision = await flow.start(VERSION);
  assert.equal(decision.kind === "refused" && decision.why, "draining");
  untouched(world, host);
  assert.equal(updates.phase.kind, "idle");
  const later = await flow.start(VERSION);
  assert.equal(later.kind === "refused" && later.why, "draining", "the stop holds for good");
});

test("elsewhere: the machine's lock is held, or another process replaces the copy", async (t) => {
  const { world, host, updates, flow } = await started(t);
  host.lockTaken = true;
  assert.deepEqual(await flow.start(VERSION), {
    kind: "refused",
    why: "elsewhere",
    text: texts.UPDATE_ELSEWHERE,
  });
  untouched(world, host);
  assert.equal(updates.phase.kind, "idle", "the claim is let go");
  host.lockTaken = false;
  host.copy = { swapping: true };
  const swapping = await flow.start(VERSION);
  assert.equal(swapping.kind === "refused" && swapping.why, "elsewhere");
  untouched(world, host);
  assert.equal(updates.phase.kind, "idle");
});

test("already-runs: the version asked is not newer than the one that runs", async (t) => {
  const { world, host, updates, flow } = await started(t);
  for (const asked of [host.installed, "0.2.9"]) {
    assert.deepEqual(await flow.start(asked), {
      kind: "refused",
      why: "already-runs",
      text: fill(texts.UPDATE_ALREADY_RUNS, { latest: host.installed }),
    });
  }
  untouched(world, host);
  assert.equal(updates.phase.kind, "idle", "not a failure: the page keeps no sentence");
});

test("outside: a copy that updates outside the chat says why, and is no failure", async (t) => {
  const host = new FakeUpdatesHost();
  const { world, updates, flow } = await started(t, host);
  host.copy = { refusal: { kind: "link" } };
  assert.deepEqual(await flow.start(VERSION), {
    kind: "refused",
    why: "outside",
    text: fill(named(texts.UPDATE_OUTSIDE, PLAIN_NAMES), { reason: texts.UPDATE_REASON_LINK }),
  });
  untouched(world, host);
  assert.equal(updates.phase.kind, "idle");
});

test("unknown: npm that cannot prove the copy is a failure the page keeps", async (t) => {
  const { world, host, updates, flow } = await started(t);
  host.copy = { refusal: { kind: "npm", failure: { kind: "network" } } };
  const decision = await flow.start(VERSION);
  assert.equal(decision.kind === "refused" && decision.why, "unknown");
  assert.equal(
    decision.kind === "refused" && decision.text,
    fill(texts.UPDATE_UNKNOWN, { reason: texts.UPDATE_WHY_NETWORK }),
  );
  untouched(world, host);
  assert.equal(updates.phase.kind, "failed");
});

test("not-a-service: no service runs the daemon", async (t) => {
  const { world, host, updates, flow } = await started(t);
  host.service = false;
  assert.deepEqual(await flow.start(VERSION), {
    kind: "refused",
    why: "not-a-service",
    text: named(texts.UPDATE_NOT_A_SERVICE, PLAIN_NAMES),
  });
  untouched(world, host);
  assert.equal(updates.phase.kind, "failed");
});

test("copy-holds: the copy already holds the version, and a restart is what is left", async (t) => {
  const { world, host, updates, flow } = await started(t);
  host.held = VERSION;
  assert.deepEqual(await flow.start(VERSION), {
    kind: "refused",
    why: "copy-holds",
    text: fill(texts.UPDATE_COPY_HOLDS, { latest: VERSION, installed: host.installed }),
  });
  untouched(world, host);
  assert.equal(updates.phase.kind, "failed");
});

test("by-hand: a relay service runs from the copy, and a relay is updated by hand", async (t) => {
  const { world, host, updates, flow } = await started(t);
  host.loadedJobs = [{ title: "the default relay", version: host.installed }];
  assert.deepEqual(await flow.start(VERSION), {
    kind: "refused",
    why: "by-hand",
    text: FAKE_BY_HAND.held,
  });
  untouched(world, host);
  assert.equal(
    updates.phase.kind,
    "idle",
    "nothing was started: the panel's `blocked` keeps the sentence",
  );
  assert.ok(!host.calls.includes("restartOthers"));
});

test("by-hand-unlisted: the services beside the daemon cannot be listed, so nothing is installed", async (t) => {
  const { world, host, updates, flow } = await started(t);
  host.jobsFailure = "launchctl list failed";
  assert.deepEqual(await flow.start(VERSION), {
    kind: "refused",
    why: "by-hand-unlisted",
    text: FAKE_BY_HAND.unlisted,
  });
  untouched(world, host);
  assert.equal(updates.phase.kind, "idle");
});

test("no relay on the copy: the install goes on and the other bot instances restart as before", async (t) => {
  const { host, updates, flow } = await started(t);
  host.loadedJobs = [];
  host.others = ["work2"];
  assert.equal((await flow.start(VERSION)).kind, "started");
  await updates.settled(new AbortController().signal);
  assert.deepEqual(host.calls.slice(-3), ["restartOthers", "restart", "unlock"]);
  assert.deepEqual(host.installs, [{ copy: COPY, version: VERSION }]);
});

test("a failed install after a start ends in the failed phase, with the lock and the block let go", async (t) => {
  const { world, host, updates, flow } = await started(t);
  host.outcome = { kind: "failed", failure: { kind: "network" } };
  assert.equal((await flow.start(VERSION)).kind, "started");
  await updates.settled(new AbortController().signal);
  assert.equal(updates.phase.kind, "failed");
  assert.equal(host.heldLocks, 0);
  assert.equal(world.sessions.startsBlocked, false);
});

test("a host that throws before the decision rejects the start and lets the claim go", async (t) => {
  const { world, host, updates, flow } = await started(t);
  host.lock = async () => {
    throw new Error("the lock file is unreadable");
  };
  await assert.rejects(flow.start(VERSION), /unreadable/);
  assert.equal(updates.phase.kind, "idle");
  assert.equal(world.sessions.startsBlocked, false);
  assert.equal(updates.working, false);
});

test("two starts at once: the second finds the claim of the first before anything is awaited", async (t) => {
  const { host, updates, flow } = await started(t);
  const [first, second] = await Promise.all([flow.start(VERSION), flow.start(VERSION)]);
  assert.equal(first.kind, "started");
  assert.equal(second.kind === "refused" && second.why, "under-way");
  await updates.settled(new AbortController().signal);
  assert.equal(host.installs.length, 1);
});
