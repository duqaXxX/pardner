/**
 * The life of the processes the back end starts for itself (the reports, the usage probe and the
 * model probe) where the start never answers, on a fake `query()` through the back end's own
 * wiring; a timeout is crossed on a `FakeClock`.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { ClaudeBackend } from "../../../src/agent/claude/backend.ts";
import { MODELS_TIMEOUT } from "../../../src/agent/claude/model-probe.ts";
import { USAGE_TIMEOUT } from "../../../src/agent/claude/usage.ts";
import { FakeClock } from "../../support/fake-clock.ts";
import { FakeSdk } from "../../support/fake-query.ts";

const LIMIT = { timeout: 10_000 };
const ABOUT = { folder: "/srv/alice/app", session: "session-1", model: null };

/** Each way a side process is asked for, with the time it may take. */
const READS = {
  "the context report": {
    timeout: USAGE_TIMEOUT,
    read: (backend: ClaudeBackend, signal?: AbortSignal) => {
      const report = backend.reports.get("context");
      assert.equal(report?.about, "session");
      return report.read(ABOUT, signal);
    },
  },
  "the usage report": {
    timeout: USAGE_TIMEOUT,
    read: (backend: ClaudeBackend, signal?: AbortSignal) => {
      const report = backend.reports.get("usage");
      assert.equal(report?.about, "account");
      return report.read(signal);
    },
  },
  "the usage probe": {
    timeout: USAGE_TIMEOUT,
    read: (backend: ClaudeBackend) => backend.usageLimits(),
  },
  "the model probe": {
    timeout: MODELS_TIMEOUT,
    read: (backend: ClaudeBackend) => backend.models(),
  },
};

/** A back end whose processes never answer their start, on an empty home. */
async function backendOn(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "pardner-test-home-"));
  const sdk = new FakeSdk();
  const query: typeof sdk.query = (params) =>
    Object.assign(sdk.query(params), { initializationResult: () => new Promise(() => {}) });
  const clock = new FakeClock();
  const backend = new ClaudeBackend({ query, home, clock });
  t.after(async () => {
    await backend.close();
    await rm(home, { recursive: true, force: true });
  });
  return { sdk, clock, backend };
}

/** Lets real file reads and the fake's stream run until `done`. */
async function until(done: () => boolean): Promise<void> {
  const bound = Date.now() + 5_000;
  while (!done()) {
    assert.ok(Date.now() < bound, "what the test waits for never came");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

for (const [name, { timeout, read }] of Object.entries(READS)) {
  test(`${name} closes a process that never answered its start, at its time`, LIMIT, async (t) => {
    const { sdk, clock, backend } = await backendOn(t);
    const outcome = assert.rejects(read(backend), { name: "TimeoutError" });
    await until(() => sdk.queries.length === 1);
    await clock.advance(timeout / 1000);
    await outcome;
    assert.equal(sdk.only.closed, true);
  });

  test(`the back end's close ends ${name} at its start`, LIMIT, async (t) => {
    const { sdk, backend } = await backendOn(t);
    const outcome = assert.rejects(read(backend), /stopped/);
    await until(() => sdk.queries.length === 1);
    await backend.close();
    assert.equal(sdk.only.closed, true);
    await outcome;
    await assert.rejects(read(backend), /stopped/);
    assert.equal(sdk.queries.length, 1);
  });
}

const GONE = new Error("nobody reads it");

for (const name of ["the context report", "the usage report"] as const) {
  const { read } = READS[name];

  test(`${name} given up closes a process that never answered its start`, LIMIT, async (t) => {
    const { sdk, backend } = await backendOn(t);
    const caller = new AbortController();
    const outcome = assert.rejects(read(backend, caller.signal), GONE);
    await until(() => sdk.queries.length === 1);
    caller.abort(GONE);
    await outcome;
    assert.equal(sdk.only.closed, true);
  });

  test(`${name} given up before it is read starts no process`, LIMIT, async (t) => {
    const { sdk, backend } = await backendOn(t);
    await assert.rejects(read(backend, AbortSignal.abort(GONE)), GONE);
    assert.equal(sdk.queries.length, 0);
  });

  // Given up while the settings are still read for the start: a process made after it is closed.
  test(`${name} given up as it starts leaves no process running`, LIMIT, async (t) => {
    const { sdk, backend } = await backendOn(t);
    const caller = new AbortController();
    const outcome = assert.rejects(read(backend, caller.signal), GONE);
    caller.abort(GONE);
    await outcome;
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(sdk.queries.every((query) => query.closed));
  });
}
