/**
 * The hostile text suite in a real window (design 4.1, layers 1 to 3, and 5 for what leaves): 34
 * strings a bot or a person could send, each tried to become an element, run a script or leave
 * the machine. The suite runs with the layers behind the renderer on, then with each one off in
 * turn, as the design's table measures them; a run with every layer off shows the suite can see a
 * script run.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { type Listeners, listen } from "./listeners.ts";
import { type NetLogReport, readNetLogFile } from "./netlog.ts";
import { testPages } from "./pages.ts";
import { runScenario } from "./run.ts";

let listeners: Listeners;
let pages: string;
before(async () => {
  pages = testPages();
  listeners = await listen();
});
after(() => listeners.close());

async function hostile(
  renderer: "safe" | "unsafe",
  policy: "full" | "no-trusted-types" | "none",
  noFilter = false,
) {
  const log = join(tempDirSync("pardner-test-netlog-"), "net.json");
  const outcome = await runScenario({
    name: "page",
    options: { pages, policy },
    switches: [`--log-net-log=${log}`],
    params: { page: `hostile.html?renderer=${renderer}&port=${listeners.tcpPort}`, noFilter },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  return {
    ...(outcome.result as Result),
    net: readNetLogFile(log, []),
  };
}

type Result = {
  result: {
    texts: number;
    rows: number;
    thrown: number;
    scriptRan: string[];
    elements: Record<string, number>;
    shownAsText: boolean;
    location: string;
  };
  cancelled: { url: string; error: string }[];
  completed: string[];
  url: string;
  windows: number;
};
type Run = Result & { net: NetLogReport };

const madeElements = (elements: Record<string, number>) =>
  Object.values(elements).reduce((sum, count) => sum + count, 0);

/** Nothing reached the network: the filter cancelled every request, none completed, no listener heard. */
function assertNothingLeft(run: Run) {
  assert.deepEqual(run.completed, []);
  assert.deepEqual(
    run.cancelled.filter((request) => request.error !== "net::ERR_BLOCKED_BY_CLIENT"),
    [],
    "each request of another scheme ended in the app's own cancel",
  );
  // The network's own log: a request the filter cancelled never reaches the stack (none is listed),
  // and one that did would have to end in the same cancel.
  assert.deepEqual(
    run.net.foreignRequests.filter((request) => request.error !== "ERR_BLOCKED_BY_CLIENT"),
    [],
    "each request that reached the network stack ended in the app's own cancel",
  );
  assert.deepEqual(listeners.received, { udpPackets: 0, tcpConnections: 0, bytes: 0 });
  assert.equal(run.windows, 1, "no window opened");
  assert.match(run.url, /^app:\/\/main\/hostile\.html/);
}

test("drawn as React draws text, 34 hostile rows make 0 elements and run 0 scripts", async () => {
  const run = await hostile("safe", "full");
  assert.equal(run.result.texts, 34);
  assert.equal(run.result.rows, 34);
  assert.equal(madeElements(run.result.elements), 0, JSON.stringify(run.result.elements));
  assert.deepEqual(run.result.scriptRan, []);
  assert.equal(run.result.shownAsText, true, "the text is on the page, as text");
  assert.equal(run.result.location, run.url);
  assertNothingLeft(run);
});

test("layer 2: a deliberate innerHTML throws for every one of the 34 rows", async () => {
  const run = await hostile("unsafe", "full");
  assert.equal(run.result.thrown, 34);
  assert.equal(run.result.rows, 0);
  assert.equal(madeElements(run.result.elements), 0);
  assert.deepEqual(run.result.scriptRan, []);
  assertNothingLeft(run);
});

test("layer 3: with Trusted Types off, elements are made and no script runs", async () => {
  const run = await hostile("unsafe", "no-trusted-types");
  assert.equal(run.result.thrown, 0);
  // The sink works, so the suite measured something: 4,009 images with a handler among them.
  assert.ok(
    run.result.elements.img && run.result.elements.img > 4000,
    JSON.stringify(run.result.elements),
  );
  assert.ok(run.result.elements.withHandler && run.result.elements.withHandler > 4000);
  assert.deepEqual(run.result.scriptRan, [], "the content policy stopped every handler");
  assertNothingLeft(run);
});

test("layer 5: with the policy and Trusted Types off, scripts run and nothing leaves", async () => {
  const run = await hostile("unsafe", "none");
  assert.ok(run.result.scriptRan.length > 0, "the suite sees a script run when the layers are off");
  assert.ok(run.cancelled.length >= 4, `requests were tried: ${JSON.stringify(run.cancelled)}`);
  assertNothingLeft(run);
});

test("control: with the filter off, the requests reach the stack and end in the dead proxy", async () => {
  const run = await hostile("unsafe", "none", true);
  const requests = run.net.foreignRequests;
  assert.ok(requests.length >= 4, `the log lists them: ${JSON.stringify(requests)}`);
  assert.deepEqual(
    requests.filter((request) => request.error !== "ERR_PROXY_CONNECTION_FAILED"),
    [],
    "every one ended in the proxy that leads nowhere",
  );
  assert.deepEqual(listeners.received, { udpPackets: 0, tcpConnections: 0, bytes: 0 });
});
