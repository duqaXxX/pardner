/**
 * The Updates panel's read (`ChatInbound.panelUpdates`): what this daemon runs, the newest version
 * its last check found and where an update stands. It runs no npm, so the
 * host's slow questions are never asked; the answer to the owner's click is `update-panel.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { UpdatesPanel } from "../../../src/chat/seam.ts";
import { buildFlows } from "../../../src/core/flows/flows.ts";
import * as texts from "../../../src/core/texts.ts";
import { Updates } from "../../../src/core/updates.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { call, hold, type PlainAgent, say } from "../../support/plain-agent.ts";
import { tick } from "../../support/tick.ts";
import { FAKE_BY_HAND, FakeUpdatesHost } from "../../support/updates.ts";
import { MessagesWorld, PLAIN_NAMES } from "./messages-world.ts";

const { fill, named } = texts;
const SLOW = [
  "latest",
  "declaration",
  "updatable",
  "install",
  "lock",
  "copyVersion",
  "restartOthers",
];

/** A world whose flows read an `Updates` of the test's own, so that it can carry a build. */
async function reading(
  t: Parameters<typeof MessagesWorld.make>[0],
  host = new FakeUpdatesHost(),
  build: string | null = null,
) {
  const world = await MessagesWorld.make(t);
  const updates = new Updates(host, { now: () => world.now, build });
  const inbound = buildFlows({ ...world.deps, updates }).inbound;
  const read = async (): Promise<UpdatesPanel> => {
    const answer = await inbound.panelUpdates?.();
    assert.ok(answer !== undefined && !("refusal" in answer));
    return answer as UpdatesPanel;
  };
  return { world, host, updates, read, inbound };
}

test("before any check it says what runs and nothing else, and asks npm for nothing", async (t) => {
  const { host, read } = await reading(t);
  assert.deepEqual(await read(), {
    installed: "0.3.0",
    newer: null,
    checkedAt: null,
    checkFailure: null,
    phase: { kind: "idle" },
    blocked: null,
    build: null,
    jobs: [],
  });
  assert.deepEqual(
    host.calls.filter((call) => SLOW.some((slow) => call.startsWith(slow))),
    [],
  );
});

test("after a check it holds the newer version and when it was asked; a read asks nothing more", async (t) => {
  const { world, host, updates, read } = await reading(t);
  await updates.check();
  const mark = host.calls.length;
  const state = await read();
  assert.equal(state.newer, "0.3.1");
  assert.equal(state.checkedAt, world.now);
  assert.equal(state.checkFailure, null);
  await read();
  assert.deepEqual(
    host.calls.slice(mark).filter((call) => SLOW.some((slow) => call.startsWith(slow))),
    [],
    "no npm for a read, however often it is asked",
  );
});

/** A host whose `latest` is not answered until `release`. */
function slow() {
  const host = new FakeUpdatesHost();
  const answer = host.latest.bind(host);
  let held = Promise.withResolvers<void>();
  host.latest = async (signal) => {
    const latest = await answer(signal);
    await held.promise;
    return latest;
  };
  return {
    host,
    release: () => held.resolve(),
    holdAgain() {
      held = Promise.withResolvers<void>();
    },
  };
}

test("a read that comes while the first check runs waits for its result, and starts none (#708)", async (t) => {
  const { host, release } = slow();
  const { world, updates, read } = await reading(t, host);
  const checking = updates.check();
  let answered = false;
  const asked = read().finally(() => {
    answered = true;
  });
  await tick();
  assert.equal(answered, false, "nothing is known yet");
  release();
  const state = await asked;
  assert.equal(state.newer, "0.3.1");
  assert.equal(state.checkedAt, world.now);
  await checking;
  assert.equal(host.calls.filter((call) => call === "latest").length, 1);
});

test("an install asked while the first check runs waits for its result, and installs what was shown (#708)", async (t) => {
  const { host, release } = slow();
  const { updates, inbound } = await reading(t, host);
  const checking = updates.check();
  const asked = inbound.panelUpdate?.("0.3.1");
  await tick();
  release();
  const answer = await asked;
  assert.ok(answer !== undefined && "outcome" in answer);
  assert.deepEqual(answer.outcome, { kind: "started" });
  await checking;
  await updates.settled(new AbortController().signal);
  assert.deepEqual(
    host.installs.map((install) => install.version),
    ["0.3.1"],
  );
});

test("a later check under way holds no read: it says what the last one found", async (t) => {
  const { host, release, holdAgain } = slow();
  const { updates, read } = await reading(t, host);
  release();
  await updates.check();
  holdAgain();
  host.newest = { version: "0.3.2" };
  const checking = updates.check();
  let answered: UpdatesPanel | undefined;
  const asked = read().then((state) => {
    answered = state;
  });
  await tick();
  assert.equal(answered?.newer, "0.3.1", "answered with the check still under way");
  release();
  await Promise.all([asked, checking]);
});

test("the latest version that is not newer than the one that runs is no newer", async (t) => {
  const host = new FakeUpdatesHost();
  host.newest = { version: "0.3.0" };
  const { updates, read } = await reading(t, host);
  await updates.check();
  assert.equal((await read()).newer, null);
});

test("a check that failed says why as a clause, with the time it was tried", async (t) => {
  const host = new FakeUpdatesHost();
  host.newest = { failure: { kind: "network" } };
  const { world, updates, read } = await reading(t, host);
  await updates.check();
  const state = await read();
  assert.equal(state.checkFailure, texts.UPDATE_WHY_NETWORK);
  assert.equal(state.newer, null);
  assert.equal(state.checkedAt, world.now);
  host.newest = { failure: { kind: "other", status: 3 } };
  await updates.check();
  assert.equal((await read()).checkFailure, fill(texts.UPDATE_WHY_STATUS, { status: 3 }));
});

test("a copy that updates outside the chat says so, and so does a daemon no service runs", async (t) => {
  const host = new FakeUpdatesHost();
  host.copy = { refusal: { kind: "link" } };
  const { updates, read } = await reading(t, host);
  await updates.check();
  assert.deepEqual((await read()).blocked, {
    kind: "outside",
    text: fill(named(texts.UPDATE_OUTSIDE, PLAIN_NAMES), { reason: texts.UPDATE_REASON_LINK }),
  });
  host.copy = { copy: "/fake/lib/node_modules/pardner" };
  host.service = false;
  await updates.check();
  assert.deepEqual((await read()).blocked, {
    kind: "not-a-service",
    text: named(texts.UPDATE_NOT_A_SERVICE, PLAIN_NAMES),
  });
  host.copy = { refusal: { kind: "link" } };
  await updates.check();
  assert.equal((await read()).blocked?.kind, "outside", "the copy first: no service helps it");
});

test("where an update stands: installing, restarting with its note, failed with its sentence", async (t) => {
  const { host, updates, read } = await reading(t);
  await updates.check();
  let release: () => void = () => {};
  host.hold = new Promise((resolve) => {
    release = resolve;
  });
  host.restartFailures = [{ instance: "work2", status: 3 }];
  const done = updates.track(async () => {
    assert.ok(updates.begin("0.3.1"));
    await host.hold;
    updates.restarting("0.3.1", "Instance `work2` did not restart.");
  });
  assert.deepEqual((await read()).phase, { kind: "installing", version: "0.3.1" });
  release();
  await done;
  assert.deepEqual((await read()).phase, {
    kind: "restarting",
    version: "0.3.1",
    note: "Instance `work2` did not restart.",
  });
  updates.fail("0.3.1", "npm ended with status 1");
  assert.deepEqual((await read()).phase, {
    kind: "failed",
    version: "0.3.1",
    text: "npm ended with status 1",
  });
});

test("a dev pack tells its commit; a release carries none", async (t) => {
  const { read } = await reading(t, new FakeUpdatesHost(), "abcdef0");
  assert.equal((await read()).build, "abcdef0");
});

test("the relays of the copy are listed by the name the update's sentences use, with the version the copy holds", async (t) => {
  const host = new FakeUpdatesHost();
  host.loadedJobs = [
    { title: "the default relay", version: "0.3.0" },
    { title: "relay `mini`", version: "0.3.0" },
  ];
  const { read } = await reading(t, host);
  assert.deepEqual((await read()).jobs, [
    { name: "the default relay", version: "0.3.0" },
    { name: "relay `mini`", version: "0.3.0" },
  ]);
});

test("a copy that lists no relay says so with an empty list, and a version it cannot read is the one that runs", async (t) => {
  const host = new FakeUpdatesHost();
  const { read } = await reading(t, host);
  assert.deepEqual((await read()).jobs, []);
  host.loadedJobs = [{ title: "the default relay", version: null }];
  assert.deepEqual((await read()).jobs, [{ name: "the default relay", version: "0.3.0" }]);
});

test("a read asks the host for the relays and for no npm or lock, however often", async (t) => {
  const host = new FakeUpdatesHost();
  host.loadedJobs = [{ title: "the default relay", version: "0.3.0" }];
  const { updates, read } = await reading(t, host);
  await updates.check();
  const mark = host.calls.length;
  await read();
  await read();
  assert.deepEqual(
    host.calls.slice(mark).filter((call) => SLOW.some((slow) => call.startsWith(slow))),
    [],
  );
});
test("a copy that runs a relay says so in `blocked` before any press, the copy and the service first", async (t) => {
  const host = new FakeUpdatesHost();
  host.loadedJobs = [{ title: "the default relay", version: "0.3.0" }];
  const { updates, read } = await reading(t, host);
  await updates.check();
  assert.deepEqual((await read()).blocked, {
    kind: "by-hand",
    text: FAKE_BY_HAND.held,
  });
  host.service = false;
  assert.equal((await read()).blocked?.kind, "not-a-service", "no service helps it: that first");
  host.service = true;
  host.copy = { refusal: { kind: "link" } };
  await updates.check();
  assert.equal((await read()).blocked?.kind, "outside", "the copy first");
});

test("a listing that fails is named in `blocked`, with no relay listed; one that succeeds again clears it", async (t) => {
  const host = new FakeUpdatesHost();
  host.jobsFailure = "launchctl list failed";
  const { read } = await reading(t, host);
  const state = await read();
  assert.deepEqual(state.blocked, {
    kind: "by-hand-unlisted",
    text: FAKE_BY_HAND.unlisted,
  });
  assert.deepEqual(state.jobs, []);
  host.jobsFailure = null;
  assert.equal((await read()).blocked, null, "a copy with no relay is not blocked");
});

test("a newer version brings what it declares it needs of the other parts, with the version it belongs to", async (t) => {
  const host = new FakeUpdatesHost();
  host.declared = { kind: "declared", requires: { bot: { app: "0.3.0" } } };
  const { updates, read } = await reading(t, host);
  assert.equal((await read()).declaration, undefined, "before a check there is none");
  await updates.check();
  assert.deepEqual((await read()).declaration, {
    version: "0.3.1",
    kind: "declared",
    requires: { bot: { app: "0.3.0" } },
  });
  host.declared = { kind: "none" };
  host.newest = { version: "0.3.2" };
  await updates.check();
  assert.deepEqual((await read()).declaration, { version: "0.3.2", kind: "none" });
});

test("a release that declares nothing, and one whose declaration was not read, are told apart", async (t) => {
  const host = new FakeUpdatesHost();
  host.declared = { kind: "unknown" };
  const { updates, read } = await reading(t, host);
  await updates.check();
  assert.deepEqual((await read()).declaration, { version: "0.3.1", kind: "unknown" });
});

test("with no newer version the answer has no declaration, and a read asks npm for nothing", async (t) => {
  const host = new FakeUpdatesHost();
  host.newest = { version: "0.3.0" };
  const { updates, read } = await reading(t, host);
  await updates.check();
  const state = await read();
  assert.equal("declaration" in state, false);
  const mark = host.calls.length;
  await read();
  assert.ok(!host.calls.slice(mark).some((call) => call.startsWith("declaration")));
});

test("a read while the declaration is being read shows no newer version, and an install asked then installs nothing", async (t) => {
  const host = new FakeUpdatesHost();
  host.declared = { kind: "none" };
  let release: () => void = () => {};
  host.declarationHold = new Promise((resolve) => {
    release = resolve;
  });
  const { updates, read, inbound } = await reading(t, host);
  // A later check: the first one is what a read waits for.
  host.newest = { version: "0.3.0" };
  await updates.check();
  host.newest = { version: "0.3.1" };
  const checking = updates.check();
  for (let turn = 0; turn < 100 && !host.calls.includes("declaration 0.3.1"); turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(host.calls.includes("declaration 0.3.1"), "the read is under way");
  const during = await read();
  assert.equal(during.newer, null);
  assert.equal("declaration" in during, false);
  const answer = await inbound.panelUpdate?.("0.3.1");
  assert.ok(answer !== undefined && "outcome" in answer);
  assert.deepEqual(answer.outcome, { kind: "stale" });
  assert.deepEqual(host.installs, []);
  release();
  await checking;
  const after = await read();
  assert.equal(after.newer, "0.3.1");
  assert.deepEqual(after.declaration, { version: "0.3.1", kind: "none" });
});

// ---- what a restart would cut (#632)

/** A thread of `channel` whose turn has begun and waits in the agent until the world closes. */
async function atWork(world: MessagesWorld, channel = world.channel) {
  const owner = world.chat.as(OWNER);
  const { ref } = await owner.says(channel, "one");
  await world.settle();
  (world.agent as PlainAgent).next(say("on it"), hold());
  await owner.says(channel, "go on", { thread: ref.thread });
  await world.settle();
  return ref;
}

/** A second channel, on a folder of its own. */
function otherChannel(world: MessagesWorld): string {
  const channel = world.chat.openChannel("other");
  const folder = join(world.folder, "other");
  mkdirSync(folder);
  world.state.bind(channel, folder);
  return channel;
}

test("with work running the read carries a row per thread of every channel, and what is not sent", async (t) => {
  const { world, read } = await reading(t);
  const here = await atWork(world);
  const there = await atWork(world, otherChannel(world));
  await world.says("and then this", here.thread);
  await world.settle();
  assert.deepEqual((await read()).work, {
    rows: [
      { channel: here.channel, thread: here.thread, title: "one", hold: texts.RESTART_HOLD_TURN },
      {
        channel: there.channel,
        thread: there.thread,
        title: "one",
        hold: texts.RESTART_HOLD_TURN,
      },
    ],
    unsent: 1,
  });
});

test("a row carries the call that runs, and `unsent` is left out when nothing is queued", async (t) => {
  const { world, read } = await reading(t);
  const ref = await world.opened("one");
  const runs = new AsyncEvent();
  (world.agent as PlainAgent).next(
    call("run", { line: "npm test" }, { permission: true, asksAfter: runs.wait() }),
  );
  await world.says("run the tests", ref.thread);
  await world.settle();
  try {
    const work = (await read()).work;
    assert.equal(work?.rows.length, 1);
    assert.match(work?.rows[0]?.call ?? "", /npm test/);
    assert.ok(work !== undefined && !("unsent" in work));
  } finally {
    runs.set();
  }
});

test("with nothing running, or once a stop waits, the read carries no `work`", async (t) => {
  const { world, read } = await reading(t);
  await world.opened("one");
  assert.ok(!("work" in (await read())));
  await atWork(world);
  assert.ok("work" in (await read()));
  const cut = new AbortController();
  const drain = world.sessions.drain(cut.signal);
  await world.settle();
  assert.ok(!("work" in (await read())), "an update is refused then: there is nothing to ask");
  cut.abort();
  await drain;
});
