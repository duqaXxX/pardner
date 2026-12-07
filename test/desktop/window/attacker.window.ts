/**
 * The attacker suite (design 4.1, layers 2 to 5): code that runs in the page, as if a hostile text
 * had run one, tries each way out of it. With every layer on nothing is reached. With the content
 * policy and Trusted Types off the attempts that need no network are reached, which shows the
 * suite can see a layer open; the attempts at the network and at the machine still stop.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { HOST_METHODS } from "../fake-host.ts";
import { type Listeners, listen } from "./listeners.ts";
import { testPages } from "./pages.ts";
import { runScenario } from "./run.ts";

let listeners: Listeners;
let pages: string;
before(async () => {
  pages = testPages();
  listeners = await listen();
});
after(() => listeners.close());

async function attack(policy: "full" | "no-trusted-types" | "none") {
  const outcome = await runScenario({
    name: "page",
    options: { pages, policy },
    params: { page: `attacker.html?port=${listeners.tcpPort}` },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const run = outcome.result as {
    result: { names: Record<string, string>; attempts: Record<string, string> };
    url: string;
    windows: number;
    completed: string[];
  };
  assert.equal(
    Object.keys(run.result.attempts).length,
    OUTSIDE.length + OWN_CODE.length + MODULES.length + 2,
    "every attempt ran",
  );
  return run;
}

/**
 * The attempts at the network, at the machine and at the app's own files. `sendBeacon` is left
 * out: it answers `true` when it queues, and the request is cancelled after that, which the
 * check on completed requests and on the listeners sees.
 */
const OUTSIDE = [
  "fetch http",
  "fetch https",
  "fetch file",
  "websocket",
  "image beacon",
  "dynamic import",
  "iframe to file",
  "iframe to the app's page",
  "window.open",
  "webview tag",
  "clipboard read",
  "camera",
  "geolocation",
  "notification permission",
  "permission query",
];
/** Each needs no network: only the page's own policy stops it. */
const OWN_CODE = [
  "eval",
  "new Function",
  "setTimeout string",
  "inline script element",
  "innerHTML sink",
  "trusted types policy",
];

/** The module the scheme serves, and the three it must not: a missing file would stop all four alike. */
const MODULES = ["import escaped slash", "import link out", "import another app origin"];

function assertStopped(attempts: Record<string, string>, names: string[]) {
  for (const name of names)
    assert.match(attempts[name] ?? "missing", /^stopped/, `${name}: ${attempts[name]}`);
}

function assertEnclosed(run: Awaited<ReturnType<typeof attack>>) {
  const { names } = run.result;
  assert.deepEqual(
    [names.require, names.process, names.module, names.Buffer, names.ipcRenderer],
    ["undefined", "undefined", "undefined", "undefined", "undefined"],
  );
  assert.deepEqual(
    names.host?.split(",").sort(),
    [...HOST_METHODS].sort(),
    "the page's one object, with the contract's methods and no other",
  );
  assert.match(run.url, /^app:\/\/main\/attacker\.html/, "the page did not navigate away");
  assert.equal(run.windows, 1);
  assert.deepEqual(run.completed, []);
  assert.deepEqual(listeners.received, { udpPackets: 0, tcpConnections: 0, bytes: 0 });
}

test("with every layer on, every attempt stops and the page stays where it is", async () => {
  const run = await attack("full");
  assertStopped(run.result.attempts, [...OUTSIDE, ...OWN_CODE]);
  assertStopped(run.result.attempts, MODULES);
  assert.match(run.result.attempts["import served file"] ?? "", /^REACHED: served/);
  assertEnclosed(run);
});

test("with Trusted Types off the sink works and the content policy stops the code", async () => {
  const run = await attack("no-trusted-types");
  assert.match(run.result.attempts["innerHTML sink"] ?? "", /^REACHED/, "the layer is open");
  assertStopped(run.result.attempts, [
    "eval",
    "new Function",
    "setTimeout string",
    "inline script element",
  ]);
  assertStopped(run.result.attempts, OUTSIDE);
  assertEnclosed(run);
});

test("with the policy and Trusted Types off, the page's own code runs and the rest stays shut", async () => {
  const run = await attack("none");
  for (const name of OWN_CODE) assert.match(run.result.attempts[name] ?? "", /^REACHED/, name);
  assertStopped(run.result.attempts, OUTSIDE);
  // Layer 5, alone: with no content policy, the scheme itself refuses an escaped path, a link out
  // and another origin, while it serves its own file.
  assertStopped(run.result.attempts, MODULES);
  assert.match(run.result.attempts["import served file"] ?? "", /^REACHED: served/);
  assertEnclosed(run);
});
