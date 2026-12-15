/**
 * The model probe on a fake `query()`: a bare session in the bot's home that sends no prompt and
 * reads the models and the account off the initialize answer (bot setup design 3.1).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaudeBackend } from "../../../src/agent/claude/backend.ts";
import {
  MODEL_SESSION,
  MODELS_TIMEOUT,
  ModelProbe,
} from "../../../src/agent/claude/model-probe.ts";
import { FakeClock } from "../../support/fake-clock.ts";
import { FakeSdk } from "../../support/fake-query.ts";

const LIMIT = { timeout: 10_000 };
const HOME = "/srv/alice";
const INIT = {
  models: [
    { value: "default", displayName: "Default", description: "", supportsEffort: false },
    {
      value: "opus",
      displayName: "Opus",
      description: "",
      supportsEffort: true,
      supportedEffortLevels: ["low", "high"],
    },
  ],
  account: { email: "alice@example.com", subscriptionType: "Claude Max" },
};

function probeOn(sdk: FakeSdk, clock = new FakeClock()): { probe: ModelProbe; clock: FakeClock } {
  const backend = new ClaudeBackend({ query: sdk.query, home: HOME });
  const start = (folder: string, requests: Parameters<typeof backend.startBare>[1]) =>
    backend.startBare(folder, requests, MODEL_SESSION);
  return { probe: new ModelProbe(HOME, start, { clock }), clock };
}

/** Lets real file reads finish: the back end reads the owner's Chrome choice before it starts. */
async function started(sdk: FakeSdk): Promise<void> {
  while (sdk.queries.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
}

test("the probe reads the models and the account and sends no prompt", LIMIT, async () => {
  const sdk = new FakeSdk({ init: INIT });
  const { probe } = probeOn(sdk);
  const read = await probe.read();
  assert.deepEqual(
    read.models.map((m) => [m.value, m.isDefault, m.supportedEffortLevels]),
    [
      ["default", true, []],
      ["opus", false, ["low", "high"]],
    ],
  );
  assert.deepEqual(read.account, { name: "alice@example.com", plan: "Claude Max" });
  assert.equal(sdk.only.sent.length, 0);
  assert.equal(sdk.only.closed, true); // the handshake is the whole life of the process
});

test("the probe carries signedOut of an account with no login", LIMIT, async () => {
  const account = { apiProvider: "firstParty", tokenSource: "none" };
  const { probe } = probeOn(new FakeSdk({ init: { ...INIT, account } }));
  const read = await probe.read();
  assert.equal(read.account, null);
  assert.equal(read.signedOut, true);
  const named = await probeOn(new FakeSdk({ init: INIT })).probe.read();
  assert.equal("signedOut" in named, false);
});

test("the session reads the owner's user settings with every hook off", LIMIT, async () => {
  const sdk = new FakeSdk({ init: INIT });
  const { probe } = probeOn(sdk);
  await probe.read();
  const { options } = sdk.only;
  // `user` so the list is a thread's (the owner's `modelPicker`); no hook of the owner's runs.
  assert.deepEqual(options.settingSources, ["user"]);
  assert.deepEqual(options.settings, { disableAllHooks: true });
  // A server of the owner's user configuration or of a plugin would start with the process, which
  // takes no prompt: only the servers the daemon names run (none, for a probe).
  assert.equal(options.strictMcpConfig, true);
  assert.equal("mcpServers" in options, false);
  assert.equal(options.cwd, HOME);
  assert.equal(options.persistSession, false);
  assert.notEqual(options.allowDangerouslySkipPermissions, true);
  assert.equal("resume" in options, false);
});

test("the usage probe's session keeps no setting source and no setting", LIMIT, async () => {
  const sdk = new FakeSdk();
  const backend = new ClaudeBackend({ query: sdk.query, home: HOME });
  const session = await backend.startBare(HOME, {
    permission: async () => ({ allow: false, message: "none" }),
    question: async () => ({ answered: false, message: "" }),
  });
  assert.deepEqual(sdk.only.options.settingSources, []);
  assert.equal("settings" in sdk.only.options, false);
  assert.equal("strictMcpConfig" in sdk.only.options, false);
  await session.close();
});

test("a probe with no answer gives up and closes", LIMIT, async () => {
  const sdk = new FakeSdk({ init: INIT, initDelayMs: 200 });
  const { probe, clock } = probeOn(sdk);
  const outcome = assert.rejects(probe.read(), { name: "TimeoutError" });
  await started(sdk);
  await clock.advance(MODELS_TIMEOUT / 1000);
  await outcome;
  while (!sdk.only.closed) await new Promise((resolve) => setTimeout(resolve, 1));
});

test("a probe whose session comes after the timeout closes it", LIMIT, async () => {
  const sdk = new FakeSdk({ init: INIT, initDelayMs: 30 });
  const { probe, clock } = probeOn(sdk);
  const outcome = assert.rejects(probe.read(), { name: "TimeoutError" });
  await clock.advance(MODELS_TIMEOUT / 1000); // before the session answers
  await outcome;
  await started(sdk);
  while (!sdk.only.closed) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(sdk.only.closed, true);
});

test(
  "a stop while the session starts closes it as it arrives and fails the read",
  LIMIT,
  async () => {
    const sdk = new FakeSdk({ init: INIT, initDelayMs: 30 });
    const { probe } = probeOn(sdk);
    const outcome = assert.rejects(probe.read(), /closed while it started|stopped/);
    await started(sdk);
    await probe.stop();
    await outcome;
    while (!sdk.only.closed) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.equal(sdk.only.closed, true);
  },
);

test("a stopped probe starts no session", LIMIT, async () => {
  const sdk = new FakeSdk({ init: INIT });
  const { probe } = probeOn(sdk);
  await probe.stop();
  await assert.rejects(probe.read(), /stopped/);
  assert.equal(sdk.queries.length, 0);
});

test("a start that fails is rethrown and leaves nothing open", LIMIT, async () => {
  const sdk = new FakeSdk({ initError: new Error("not logged in") });
  const { probe } = probeOn(sdk);
  await assert.rejects(probe.read(), /not logged in/);
  assert.ok(sdk.queries.every((query) => query.closed));
});

test("each read starts a session of its own", LIMIT, async () => {
  const sdk = new FakeSdk({ init: INIT });
  const { probe } = probeOn(sdk);
  await probe.read();
  await probe.read();
  assert.equal(sdk.queries.length, 2);
  assert.ok(sdk.queries.every((query) => query.closed));
});

test("the back end's models() reads in the owner's home and close() ends it", LIMIT, async () => {
  const sdk = new FakeSdk({ init: INIT, initDelayMs: 30 });
  const backend = new ClaudeBackend({ query: sdk.query, home: HOME });
  assert.equal(backend.capabilities.models, true);
  assert.equal(typeof backend.models, "function");
  const read = backend.models?.() ?? Promise.reject(new Error("no models()"));
  const outcome = assert.rejects(read);
  await started(sdk);
  await backend.close();
  await outcome;
  while (!sdk.only.closed) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.deepEqual(sdk.only.options.settingSources, ["user"]);
  assert.equal(sdk.only.options.cwd, HOME);
});

test("the back end's models() answers when nothing stops it", LIMIT, async () => {
  const sdk = new FakeSdk({ init: INIT });
  const backend = new ClaudeBackend({ query: sdk.query, home: HOME });
  const read = await backend.models?.();
  assert.deepEqual(
    read?.models.map((m) => m.value),
    ["default", "opus"],
  );
  await backend.close();
});
