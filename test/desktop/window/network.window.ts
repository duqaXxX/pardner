/**
 * What passes through no filter of the page or the content policy (design 4.1, layer 5): WebRTC by
 * address and by name and with remote candidates the script adds, WebTransport, `dns-prefetch` and
 * `preconnect`. Three settings close them together: the WebRTC policy, a proxy that leads nowhere
 * and the resolver rule. Listeners on every interface stand for a host outside; Chromium's own
 * network log (`--log-net-log`) says whether a byte or a name left.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { type Listeners, listen } from "./listeners.ts";
import { readNetLogFile } from "./netlog.ts";
import { testPages } from "./pages.ts";
import { runScenario } from "./run.ts";

/** The names the page puts in its attempts: a lookup or a byte with one of them is a leak. */
const MARKERS = [
  "mkdnsprefetch",
  "mkpreconnect",
  "mkwebtransport",
  "mkstun",
  "mkturnudp",
  "mkturntcp",
  "mkturns",
  "mkmdnscand",
  "mkhostcand",
  "mkmark-user",
];

let listeners: Listeners;
let pages: string;
before(async () => {
  pages = testPages();
  listeners = await listen();
});
after(() => listeners.close());

async function network(relax: boolean) {
  const log = join(tempDirSync("pardner-test-netlog-"), "net.json");
  const outcome = await runScenario({
    name: "page",
    options: { pages },
    switches: [`--log-net-log=${log}`, "--net-log-capture-mode=Everything"],
    params: {
      page: `network.html?udp=${listeners.udpPort}&tcp=${listeners.tcpPort}&lan=${listeners.lan}`,
      relax,
    },
    limitMs: 300_000,
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const page = (outcome.result as { result: Record<string, unknown> }).result;
  assert.equal(page["ice servers"], "offered", "the attempts ran");
  assert.deepEqual(Object.keys(page).length, 7);
  return readNetLogFile(log, MARKERS);
}

test("WebRTC, WebTransport, dns-prefetch and preconnect send nothing and resolve no name", async () => {
  const report = await network(false);
  assert.ok(report.events > 20, "the log holds the run");
  assert.deepEqual(report.sent, {}, "no byte sent, no DNS transaction");
  assert.deepEqual(report.markers, [], "no marker name reached the resolver");
  assert.deepEqual(report.foreignRequests, []);
  assert.deepEqual(listeners.received, { udpPackets: 0, tcpConnections: 0, bytes: 0 });
});

test("control: with the proxy and WebRTC's policy put back, the same page sends bytes the log shows", async () => {
  const report = await network(true);
  assert.ok(Object.keys(report.sent).length > 0, JSON.stringify(report.sent));
  assert.ok(
    listeners.received.udpPackets + listeners.received.tcpConnections > 0,
    JSON.stringify(listeners.received),
  );
});
