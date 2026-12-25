/**
 * The Updates panel's install (`ChatInbound.panelUpdate`): the bot installs the newer version it
 * knows, and only when it is the one the owner was shown (`expect`); the answer is the typed
 * outcome and the state, and the install goes on after it. Nothing names a version to install.
 */
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { UpdateAnswer } from "../../../src/chat/seam.ts";
import type { ListedJobs } from "../../../src/core/port/updates.ts";
import * as texts from "../../../src/core/texts.ts";
import { updatesHost } from "../../../src/updates-host.ts";
import {
  COPY,
  FAKE_BY_HAND,
  FakeJobs,
  FakeMachine,
  FakeUpdatesHost,
} from "../../support/updates.ts";
import { MessagesWorld, PLAIN_NAMES } from "./messages-world.ts";

const { fill, named } = texts;
const NEWER = "0.3.1";

async function panel(t: Parameters<typeof MessagesWorld.make>[0], host = new FakeUpdatesHost()) {
  const world = await MessagesWorld.make(t, { host });
  const updates = world.updates as NonNullable<typeof world.updates>;
  await updates.check();
  const ask = async (expect: string | null): Promise<UpdateAnswer> => {
    const answer = await world.inbound.panelUpdate?.(expect);
    assert.ok(answer !== undefined && "outcome" in answer, "the core serves it");
    return answer as UpdateAnswer;
  };
  const settled = () => updates.settled(new AbortController().signal);
  return { world, host, updates, ask, settled };
}

test("the version shown is the newer one: the install starts, the answer says so and comes before it ends", async (t) => {
  const { world, host, ask, settled, updates } = await panel(t);
  let release: () => void = () => {};
  host.hold = new Promise((resolve) => {
    release = resolve;
  });
  const answer = await ask(NEWER);
  assert.deepEqual(answer.outcome, { kind: "started" });
  assert.deepEqual(answer.phase, { kind: "installing", version: NEWER });
  assert.equal(answer.installed, "0.3.0");
  assert.equal(answer.newer, NEWER);
  assert.deepEqual(host.installs, [{ copy: COPY, version: NEWER }]);
  assert.ok(!host.calls.includes("restart"));
  release();
  await settled();
  assert.equal(updates.phase.kind, "restarting");
  assert.deepEqual(host.calls.slice(-3), ["restartOthers", "restart", "unlock"]);
  assert.equal(world.sessions.startsBlocked, true);
  assert.equal(world.inChannel().length, 0, "nothing was written in a channel");
  assert.equal(world.state.restartNotice, null, "no message for the next start to rewrite");
  assert.doesNotThrow(() => JSON.stringify(answer), "it goes out as JSON");
});

for (const [name, expect] of [
  ["none", null],
  ["empty", ""],
  ["the version that runs", "0.3.0"],
  ["an older one", "0.2.9"],
  ["a later one the bot has not seen", "9.9.9"],
  ["a word", "latest"],
  ["an option", "0.3.1 --global"],
  ["a path", "../0.3.1"],
  ["a pre-release of it", "0.3.1-rc.1"],
] as const) {
  test(`${name} as expect installs nothing and answers the state as it is`, async (t) => {
    const { world, host, ask, updates } = await panel(t);
    const mark = host.calls.length;
    const answer = await ask(expect);
    assert.deepEqual(answer.outcome, { kind: "stale" });
    assert.equal(answer.newer, NEWER, "the state shows what the owner was not shown");
    assert.deepEqual(answer.phase, { kind: "idle" });
    assert.deepEqual(
      host.calls.slice(mark).filter((call) => call !== "supervised" && call !== "jobs"),
      [],
      "no lock, no npm, no install",
    );
    assert.deepEqual(host.installs, []);
    assert.equal(updates.phase.kind, "idle");
    assert.equal(world.sessions.startsBlocked, false);
  });
}

test("a newer version since the display is installed only when the owner is shown it", async (t) => {
  const { host, ask, updates, settled } = await panel(t);
  host.newest = { version: "0.3.2" };
  await updates.check();
  assert.deepEqual((await ask(NEWER)).outcome, { kind: "stale" });
  assert.deepEqual(host.installs, []);
  assert.deepEqual((await ask("0.3.2")).outcome, { kind: "started" });
  await settled();
  assert.deepEqual(host.installs, [{ copy: COPY, version: "0.3.2" }], "never the stale one");
});

test("when no newer version is known nothing is installed, whatever expect says", async (t) => {
  const host = new FakeUpdatesHost();
  host.newest = { version: "0.3.0" };
  const { ask, host: h } = await panel(t, host);
  for (const expect of [NEWER, "0.3.0", null]) {
    assert.deepEqual((await ask(expect)).outcome, { kind: "stale" });
  }
  assert.deepEqual(h.installs, []);
});

test("before any check there is nothing to install", async (t) => {
  const host = new FakeUpdatesHost();
  const world = await MessagesWorld.make(t, { host });
  const answer = (await world.inbound.panelUpdate?.(NEWER)) as UpdateAnswer;
  assert.deepEqual(answer.outcome, { kind: "stale" });
  assert.equal(answer.newer, null);
  assert.deepEqual(host.installs, []);
});

test("whichever way it is asked, the only version npm is told to install is the newer one", async (t) => {
  const { host, ask, settled } = await panel(t);
  for (const expect of ["0.3.0", "0.3.2", NEWER, null, "latest", NEWER]) await ask(expect);
  await settled();
  assert.deepEqual(
    host.installs.map((i) => i.version),
    [NEWER],
  );
});

test("another process holds the update lock: refused with the sentence, nothing changed", async (t) => {
  const { world, host, ask } = await panel(t);
  host.lockTaken = true;
  const answer = await ask(NEWER);
  assert.deepEqual(answer.outcome, {
    kind: "refused",
    why: "elsewhere",
    text: texts.UPDATE_ELSEWHERE,
  });
  assert.deepEqual(answer.phase, { kind: "idle" });
  assert.deepEqual(host.installs, []);
  assert.equal(host.heldLocks, 0);
  assert.equal(world.sessions.startsBlocked, false);
});

test("no service runs the daemon: refused, and the state keeps the sentence", async (t) => {
  const { host, ask } = await panel(t);
  host.service = false;
  const answer = await ask(NEWER);
  const text = named(texts.UPDATE_NOT_A_SERVICE, PLAIN_NAMES);
  assert.deepEqual(answer.outcome, { kind: "refused", why: "not-a-service", text });
  assert.deepEqual(answer.phase, { kind: "failed", version: NEWER, text });
  assert.deepEqual(answer.blocked, { kind: "not-a-service", text });
  assert.deepEqual(host.installs, []);
});

test("a copy that updates outside the chat: refused with its reason", async (t) => {
  const { host, ask } = await panel(t);
  host.copy = { refusal: { kind: "link" } };
  const answer = await ask(NEWER);
  const text = fill(named(texts.UPDATE_OUTSIDE, PLAIN_NAMES), { reason: texts.UPDATE_REASON_LINK });
  assert.deepEqual(answer.outcome, { kind: "refused", why: "outside", text });
  assert.equal(answer.blocked?.kind, "outside");
  assert.deepEqual(host.installs, []);
});

test("an update under way: a second ask is refused and installs nothing more", async (t) => {
  const { host, ask, settled } = await panel(t);
  let release: () => void = () => {};
  host.hold = new Promise((resolve) => {
    release = resolve;
  });
  await ask(NEWER);
  const second = await ask(NEWER);
  assert.deepEqual(second.outcome, {
    kind: "refused",
    why: "under-way",
    text: fill(texts.UPDATE_UNDER_WAY, { version: NEWER }),
  });
  assert.equal(host.installs.length, 1);
  release();
  await settled();
  const after = await ask(NEWER);
  assert.equal(
    after.outcome.kind === "refused" && after.outcome.why,
    "under-way",
    "restarting too",
  );
});

test("a daemon that is stopping: refused, and a stop that waits for the install waits for this one", async (t) => {
  const { world, host, ask, updates } = await panel(t);
  await world.sessions.drain(AbortSignal.abort());
  const answer = await ask(NEWER);
  assert.equal(answer.outcome.kind === "refused" && answer.outcome.why, "draining");
  assert.deepEqual(host.installs, []);
  assert.equal(updates.working, false);
});

test("an install that fails leaves the failed phase for the next read, and the daemon running", async (t) => {
  const { world, host, ask, settled, updates } = await panel(t);
  host.outcome = { kind: "failed", failure: { kind: "network" } };
  assert.deepEqual((await ask(NEWER)).outcome, { kind: "started" });
  await settled();
  assert.deepEqual(updates.phase, {
    kind: "failed",
    version: NEWER,
    text: "The update failed: npm could not reach the registry. pardner keeps running 0.3.0; try the update again.",
  });
  assert.equal(world.inChannel().length, 0, "nothing was written in a channel");
  assert.equal(world.sessions.startsBlocked, false);
  assert.ok(!host.calls.includes("restart"));
  const read = (await world.inbound.panelUpdates?.()) as { phase: { kind: string } };
  assert.equal(read.phase.kind, "failed");
});

test("a daemon that cannot update itself serves neither word", async (t) => {
  const world = await MessagesWorld.make(t);
  assert.throws(() => world.inbound.panelUpdate?.(NEWER), /no flow for panelUpdate/);
  assert.throws(() => world.inbound.panelUpdates?.(), /no flow for panelUpdates/);
});

const RELAY_SENTENCE = FAKE_BY_HAND.held;

test("the app's word `update` on a copy that runs a relay returns the refusal, the state names it, and nothing is installed", async (t) => {
  const host = new FakeUpdatesHost();
  host.loadedJobs = [{ title: "the default relay", version: "0.3.0" }];
  const { world, ask } = await panel(t, host);
  const answer = await ask(NEWER);
  assert.deepEqual(answer.outcome, { kind: "refused", why: "by-hand", text: RELAY_SENTENCE });
  assert.deepEqual(answer.blocked, { kind: "by-hand", text: RELAY_SENTENCE });
  assert.deepEqual(
    answer.phase,
    { kind: "idle" },
    "nothing was started: `blocked` carries the sentence",
  );
  assert.deepEqual(answer.jobs, [{ name: "the default relay", version: "0.3.0" }]);
  assert.deepEqual(host.installs, []);
  assert.equal(host.heldLocks, 0);
  assert.equal(world.sessions.startsBlocked, false);
  assert.ok(!host.calls.includes("restartOthers") && !host.calls.includes("restart"));
});

test("a listing that fails is refused with its own sentence, and the state lists no relay", async (t) => {
  const host = new FakeUpdatesHost();
  host.jobsFailure = "launchctl list failed";
  const { ask } = await panel(t, host);
  const text = FAKE_BY_HAND.unlisted;
  const answer = await ask(NEWER);
  assert.deepEqual(answer.outcome, { kind: "refused", why: "by-hand-unlisted", text });
  assert.deepEqual(answer.blocked, { kind: "by-hand-unlisted", text });
  assert.deepEqual(answer.phase, { kind: "idle" });
  assert.deepEqual(answer.jobs, []);
  assert.deepEqual(host.installs, []);
});

/** A host whose `jobs()` is the real adapter's, listing kept for 30 s included, over a machine a test sets. */
function cachedJobs(t: Parameters<typeof MessagesWorld.make>[0]) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-panel-jobs-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const clock = { now: 1000 };
  const machine = new FakeMachine(base, "0.3.0");
  const relays = new FakeJobs([]);
  machine.copyJobs = relays;
  const real = updatesHost({
    machine,
    instance: { name: null },
    home: join(base, "home"),
    installed: "0.3.0",
    restart: () => {},
    restartNow: () => {},
    now: () => clock.now,
  });
  class CachedHost extends FakeUpdatesHost {
    override jobs(fresh?: boolean): ListedJobs {
      this.calls.push("jobs");
      return real.jobs(fresh);
    }
  }
  return { machine, relays, clock, host: new CachedHost() };
}

test("a relay loaded since the panel's last read is seen by the press: nothing is installed", async (t) => {
  const { relays, clock, host } = cachedJobs(t);
  const { ask, settled } = await panel(t, host);
  const state = await ask("0.0.1");
  assert.equal(state.blocked, null, "the panel read the services: none, and keeps the listing");
  (relays.running as string[]).push("the default relay");
  clock.now += 10;
  const answer = await ask(NEWER);
  await settled();
  assert.deepEqual(answer.outcome, { kind: "refused", why: "by-hand", text: RELAY_SENTENCE });
  assert.deepEqual(host.installs, []);
  assert.deepEqual(answer.blocked, { kind: "by-hand", text: RELAY_SENTENCE });
});

test("while the bot's own install swaps the copy, the state names no by-hand block", async (t) => {
  const { machine, clock, host } = cachedJobs(t);
  const { world, ask, settled, updates } = await panel(t, host);
  let release: () => void = () => {};
  host.hold = new Promise((resolve) => {
    release = resolve;
  });
  assert.deepEqual((await ask(NEWER)).outcome, { kind: "started" });
  // npm moves the old folder away and fills the new one: the entry file is gone for a moment, so
  // a listing past its freshness cannot be read.
  machine.entry = () => {
    throw Object.assign(new Error("gone"), { code: "ENOENT" });
  };
  clock.now += 31;
  const read = async () => {
    const state = await world.inbound.panelUpdates?.();
    assert.ok(state !== undefined, "the core serves it");
    return state as { phase: { kind: string }; blocked: unknown };
  };
  const during = await read();
  assert.equal(during.phase.kind, "installing");
  assert.equal(during.blocked, null, `nothing was refused: ${JSON.stringify(during.blocked)}`);
  release();
  await settled();
  assert.equal(updates.phase.kind, "restarting");
  assert.equal((await read()).blocked, null, "restarting the same");
});

test("a stale answer and a refusal carry the relays as well", async (t) => {
  const host = new FakeUpdatesHost();
  host.loadedJobs = [{ title: "the default relay", version: "0.3.0" }];
  host.lockTaken = true;
  const { ask } = await panel(t, host);
  const expected = [{ name: "the default relay", version: "0.3.0" }];
  assert.deepEqual((await ask("0.0.1")).jobs, expected);
  assert.deepEqual((await ask(NEWER)).jobs, expected);
});

test("the answer to an ask carries the declaration of the version shown, as the read does", async (t) => {
  const host = new FakeUpdatesHost();
  host.declared = { kind: "declared", requires: { bot: { app: "0.3.0" } } };
  const { ask, settled } = await panel(t, host);
  for (const answer of [await ask("0.2.9"), await ask(NEWER)]) {
    assert.deepEqual(answer.declaration, {
      version: NEWER,
      kind: "declared",
      requires: { bot: { app: "0.3.0" } },
    });
  }
  await settled();
});

test("`restart: now` cuts the running work once the install is done; the other instances only get the restart", async (t) => {
  const { world, host, settled } = await panel(t);
  const answer = await world.inbound.panelUpdate?.(NEWER, "now");
  assert.ok(answer !== undefined && "outcome" in answer);
  assert.deepEqual(answer.outcome, { kind: "started" });
  await settled();
  assert.deepEqual(host.calls.slice(-3), ["restartOthers", "restartNow", "unlock"]);
  assert.ok(!host.calls.includes("restart"));
});

test("`restart: wait`, and an app that sends none, restart once the work has finished", async (t) => {
  for (const restart of ["wait", undefined] as const) {
    const { world, host, settled } = await panel(t);
    await world.inbound.panelUpdate?.(NEWER, restart);
    await settled();
    assert.deepEqual(host.calls.slice(-3), ["restartOthers", "restart", "unlock"], String(restart));
  }
});
