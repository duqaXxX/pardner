/**
 * The relay's pushes to Apple (push design 7), against a stand-in for Apple's service. What Apple
 * takes is from its pages, read 2026-12-27: sending-notification-requests-to-apns,
 * establishing-a-token-based-connection-to-apns, handling-notification-responses-from-apns and
 * generating-a-remote-notification.
 */
import assert from "node:assert/strict";
import crypto, { randomBytes, verify } from "node:crypto";
import dns from "node:dns";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import http2, { sensitiveHeaders } from "node:http2";
import { syncBuiltinESMExports } from "node:module";
import { Socket } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { RING_CODE } from "../../src/protocol/frames.ts";
import { PUSH_ENVELOPE_MAX } from "../../src/protocol/push.ts";
import { APNS_ORIGINS, APNS_TIMEOUT_MS, Apns, type ApnsDeps } from "../../src/relay/apns.ts";
import { createLog } from "../../src/relay/log.ts";
import { freePort, muteServer } from "../support/tcp.ts";
import { tempDirSync } from "../support/temp.ts";
import { tick } from "../support/tick.ts";
import {
  type Answer,
  addKey,
  decoded,
  fakeApns,
  KEY_ID,
  resetsReadApart,
  ringFrame,
  TEAM_ID,
  TOPIC,
} from "./apns-support.ts";
import { until } from "./bot-rig.ts";
import { makeRelayDir } from "./support.ts";

const AT = 1_800_000_000_000;
const MINUTE = 60_000;

/** A relay folder, a fake service for each environment, and the sender over them, on a clock the test sets. */
async function world(over: Partial<ApnsDeps> & { maxStreams?: number } = {}) {
  const dir = tempDirSync("pardner-test-relay-");
  makeRelayDir(dir);
  const { maxStreams, ...given } = over;
  const streams = maxStreams === undefined ? {} : { maxStreams };
  const sandbox = await fakeApns(streams);
  const production = await fakeApns(streams);
  const lines: string[] = [];
  const clock = { now: AT };
  const apns = new Apns({
    dir,
    log: createLog((line) => lines.push(line.replace(/^\S+ \S+ /, ""))),
    now: () => clock.now,
    origins: { sandbox: sandbox.origin, production: production.origin },
    ...given,
  });
  return { dir, sandbox, production, apns, lines, clock };
}

/** Apple's two services, both a server that takes connections and never says a word. */
async function muteService(t: TestContext) {
  const mute = await muteServer();
  t.after(mute.close);
  const origin = `https://127.0.0.1:${mute.port}`;
  return { taken: mute.taken, origins: { sandbox: origin, production: origin } };
}

/** A service whose connections open when the test says: the lookup of its name waits until then. */
async function lateService(t: TestContext) {
  const service = await fakeApns();
  const waiting: (() => void)[] = [];
  const lookup = dns.lookup as (...args: unknown[]) => void;
  t.mock.method(dns, "lookup", (host: string, options: object, done: unknown) => {
    // A server's own address is looked up here too. The service listens on IPv4 alone.
    if (host !== "localhost") lookup(host, options, done);
    else waiting.push(() => lookup(host, { ...options, family: 4 }, done));
  });
  const origin = service.origin.replace("127.0.0.1", "localhost");
  const open = () => {
    for (const go of waiting.splice(0)) go();
  };
  return { service, waiting, open, origins: { sandbox: origin, production: origin } };
}

/** `until` for a test that holds `setTimeout`: it waits on the event loop alone. */
async function reached(done: () => boolean, what: string) {
  for (const end = Date.now() + 10_000; !done(); await tick())
    assert.ok(Date.now() < end, `waited for ${what}`);
}

test("a ring is one POST as Apple's pages ask, with a fixed alert around the envelope, and is answered ok", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  const { publicKey } = addKey(w.dir, "sandbox");
  const ring = ringFrame();
  assert.equal(await w.apns.send(ring), 0);
  assert.equal(w.production.asked.length, 0);
  assert.equal(w.sandbox.asked.length, 1);
  const [{ headers, body }] = w.sandbox.asked as [(typeof w.sandbox.asked)[number]];
  assert.equal(headers[":method"], "POST");
  // Kept out of the header table, as Apple asks.
  assert.deepEqual(headers[sensitiveHeaders as unknown as string], [":path", "authorization"]);
  assert.equal(headers[":path"], `/3/device/${Buffer.from(ring.token).toString("hex")}`);
  assert.equal(headers["apns-push-type"], "alert");
  assert.equal(headers["apns-priority"], "10");
  assert.equal(headers["apns-topic"], TOPIC);
  assert.equal(headers["apns-expiration"], "1800000000", "whole seconds, from milliseconds");
  const collapse = String(headers["apns-collapse-id"]);
  assert.equal(collapse, Buffer.from(ring.collapse).toString("hex"));
  assert.equal(Buffer.byteLength(collapse), 64, "Apple's limit");
  assert.deepEqual(JSON.parse(body), {
    aps: {
      alert: { title: "Pardner", body: "Something is waiting" },
      "mutable-content": 1,
      sound: "default",
    },
    envelope: Buffer.from(ring.envelope).toString("base64"),
  });
  const jwt = decoded(headers.authorization);
  assert.deepEqual(jwt.header, { alg: "ES256", kid: KEY_ID });
  assert.deepEqual(jwt.claims, { iss: TEAM_ID, iat: AT / 1000 });
  assert.equal(jwt.signature.length, 64, "r then s, as JWS asks");
  assert.ok(
    verify("sha256", jwt.signed, { key: publicKey, dsaEncoding: "ieee-p1363" }, jwt.signature),
  );
  assert.deepEqual(w.lines, ["INFO relay: push sandbox: ok"]);
});

test("the provider token is used again up to 40 minutes and made anew past it, whichever way the clock moved", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  const tokenAt = async (minutes: number, extra = 0) => {
    w.clock.now = AT + minutes * MINUTE + extra;
    assert.equal(await w.apns.send(ringFrame()), 0);
    return decoded(w.sandbox.asked.at(-1)?.headers.authorization);
  };
  const first = await tokenAt(0);
  assert.equal((await tokenAt(40)).token, first.token, "at 40 minutes, still the one");
  const second = await tokenAt(40, 1000);
  assert.notEqual(second.token, first.token);
  assert.equal(second.claims.iat, AT / 1000 + 40 * 60 + 1);
  // The clock set back: a token dated past now would otherwise be kept until it caught up.
  const third = await tokenAt(-10);
  assert.notEqual(third.token, second.token);
  assert.equal(third.claims.iat, AT / 1000 - 600);
});

test("a token Apple calls expired is made anew at the next ring, 20 minutes after it at the soonest", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  const expired = { status: 403, reason: "ExpiredProviderToken" };
  const tokenAt = async (minutes: number, answer: Answer = { status: 200 }) => {
    w.clock.now = AT + minutes * MINUTE;
    w.sandbox.answers(() => answer);
    await w.apns.send(ringFrame());
    return decoded(w.sandbox.asked.at(-1)?.headers.authorization).token;
  };
  const first = await tokenAt(0);
  await tokenAt(19, expired);
  assert.equal(await tokenAt(19), first, "Apple takes no new token this soon");
  await tokenAt(20, expired);
  const second = await tokenAt(20);
  assert.notEqual(second, first);
  // Another refusal is no word about the token's age.
  await tokenAt(40, { status: 403, reason: "InvalidProviderToken" });
  assert.equal(await tokenAt(40), second);
});

test("each environment goes to its own service with its own key and topic", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  const sandbox = addKey(w.dir, "sandbox", { keyId: "SANDBOX123", topic: "com.example.app.dev" });
  const production = addKey(w.dir, "production", { keyId: "PRODUCTION" });
  assert.equal(await w.apns.send(ringFrame({ topic: "com.example.app.dev" })), 0);
  assert.equal(await w.apns.send(ringFrame({ environment: "production" })), 0);
  for (const [fake, key, kid, topic] of [
    [w.sandbox, sandbox, "SANDBOX123", "com.example.app.dev"],
    [w.production, production, "PRODUCTION", TOPIC],
  ] as const) {
    assert.equal(fake.asked.length, 1);
    assert.equal(fake.asked[0]?.headers["apns-topic"], topic);
    const jwt = decoded(fake.asked[0]?.headers.authorization);
    assert.equal(jwt.header.kid, kid);
    assert.ok(
      verify(
        "sha256",
        jwt.signed,
        { key: key.publicKey, dsaEncoding: "ieee-p1363" },
        jwt.signature,
      ),
    );
  }
});

test("an environment with no key is off, and a topic that is not the key's is failed: nothing is sent", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  assert.equal(await w.apns.send(ringFrame()), RING_CODE.off);
  addKey(w.dir, "production");
  assert.equal(await w.apns.send(ringFrame()), RING_CODE.off, "the other environment's key only");
  const other = ringFrame({ environment: "production", topic: "com.example.other" });
  assert.equal(await w.apns.send(other), RING_CODE.failed);
  assert.equal(w.sandbox.connections.length + w.production.connections.length, 0);
  assert.deepEqual(w.lines, [
    "INFO relay: push sandbox: off (no key)",
    "INFO relay: push sandbox: off (no key)",
    "INFO relay: push production: failed (a topic with no key)",
  ]);
});

test("Apple's answers: 410 alone says the token is dead, every other refusal is failed, and the log holds its reason", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  const cases: [number, string | undefined, number, string][] = [
    [200, undefined, 0, "ok"],
    [410, "Unregistered", RING_CODE.dead, "dead (410 Unregistered)"],
    [410, "ExpiredToken", RING_CODE.dead, "dead (410 ExpiredToken)"],
    [400, "BadDeviceToken", RING_CODE.failed, "failed (400 BadDeviceToken)"],
    [400, "DeviceTokenNotForTopic", RING_CODE.failed, "failed (400 DeviceTokenNotForTopic)"],
    [403, "InvalidProviderToken", RING_CODE.failed, "failed (403 InvalidProviderToken)"],
    [413, "PayloadTooLarge", RING_CODE.failed, "failed (413 PayloadTooLarge)"],
    [429, "TooManyRequests", RING_CODE.failed, "failed (429 TooManyRequests)"],
    [500, "InternalServerError", RING_CODE.failed, "failed (500 InternalServerError)"],
    [503, "Shutdown", RING_CODE.failed, "failed (503 Shutdown)"],
  ];
  for (const [status, reason, code, said] of cases) {
    w.sandbox.answers(() => (reason ? { status, reason } : { status }));
    assert.equal(await w.apns.send(ringFrame()), code, said);
    assert.equal(w.lines.at(-1), `INFO relay: push sandbox: ${said}`);
  }
  assert.equal(w.sandbox.asked.length, cases.length, "each is sent once, never again");
});

test("an answer whose reason is no word of Apple's is logged as unreadable, its bytes never", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  const bodies = [
    "<html>bad gateway</html>",
    JSON.stringify({ reason: "two words\nand a line" }),
    JSON.stringify({ reason: 7 }),
    "null",
    "",
    "x".repeat(200_000),
  ];
  for (const body of bodies) {
    w.sandbox.answers(() => ({ status: 400, body }));
    assert.equal(await w.apns.send(ringFrame()), RING_CODE.failed);
    assert.equal(w.lines.at(-1), "INFO relay: push sandbox: failed (400 unreadable)");
  }
});

test("the log holds no token, envelope, provider token or key, whatever the answer", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  const { pem } = addKey(w.dir, "sandbox");
  const ring = ringFrame();
  // A service that sends back what it was given.
  w.sandbox.answers((r) => ({ status: 400, body: JSON.stringify({ reason: r.headers[":path"] }) }));
  await w.apns.send(ring);
  w.sandbox.answers(() => ({ status: 200 }));
  await w.apns.send(ring);
  const log = w.lines.join("\n");
  const secrets = [
    Buffer.from(ring.token).toString("hex"),
    Buffer.from(ring.envelope).toString("base64").slice(0, 40),
    decoded(w.sandbox.asked[0]?.headers.authorization).token.slice(0, 40),
    pem.split("\n")[1] as string,
    KEY_ID,
    TEAM_ID,
  ];
  for (const secret of secrets) assert.ok(!log.includes(secret), secret);
});

test("one connection serves the rings, and a new one is opened after the service says goaway", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  const dialed = t.mock.method(http2, "connect");
  syncBuiltinESMExports();
  t.after(() => {
    dialed.mock.restore();
    syncBuiltinESMExports();
  });
  await w.apns.send(ringFrame());
  await w.apns.send(ringFrame());
  assert.deepEqual(
    w.sandbox.asked.map((r) => r.connection),
    [1, 1],
  );
  w.sandbox.connections[0]?.goaway();
  // What the sender reads at its next ring. When the old connection's socket ends is Node's: 26.5.1
  // leaves it open until the service closes it.
  const first = dialed.mock.calls[0]?.result;
  await until(() => first?.closed === true, "the sender's connection was told to go away", 10_000);
  assert.equal(await w.apns.send(ringFrame()), 0);
  assert.equal(w.sandbox.asked.at(-1)?.connection, 2);
});

test("a key stored while the relay runs is used at the next ring, on a new connection", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  await w.apns.send(ringFrame());
  const { publicKey } = addKey(w.dir, "sandbox", { keyId: "ROTATED123" });
  assert.equal(await w.apns.send(ringFrame()), 0);
  const [, after] = w.sandbox.asked;
  // Apple: a token of another key on the same connection is refused (`UnrelatedKeyIdInToken`).
  assert.equal(after?.connection, 2);
  const jwt = decoded(after?.headers.authorization);
  assert.equal(jwt.header.kid, "ROTATED123");
  assert.ok(
    verify("sha256", jwt.signed, { key: publicKey, dsaEncoding: "ieee-p1363" }, jwt.signature),
  );
  await until(() => w.sandbox.closed() === 1, "the old key's connection has ended", 10_000);
});

test("a key file that is removed stops the sending, and ends its connection", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  await w.apns.send(ringFrame());
  rmSync(join(w.dir, "apns-sandbox.json"));
  assert.equal(await w.apns.send(ringFrame()), RING_CODE.off);
  await until(() => w.sandbox.closed() === 1, "its connection has ended", 10_000);
  assert.equal(w.sandbox.asked.length, 1);
});

test("rings at once on a new connection to a service that takes one stream all arrive", async (t) => {
  const w = await world({ maxStreams: 1 });
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  const answers = await Promise.all([1, 2, 3, 4].map(() => w.apns.send(ringFrame())));
  assert.deepEqual(answers, [0, 0, 0, 0]);
});

test("a call that gets no answer ends at the time limit as failed, and the next ring connects anew", async (t) => {
  // Room for the second ring, which must be answered within the same limit on a loaded machine.
  const w = await world({ timeoutMs: 2000 });
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  w.sandbox.answers(() => "hold");
  assert.equal(await w.apns.send(ringFrame()), RING_CODE.failed);
  assert.equal(w.lines.at(-1), "INFO relay: push sandbox: failed (timeout)");
  w.sandbox.answers(() => ({ status: 200 }));
  assert.equal(await w.apns.send(ringFrame()), 0);
  assert.equal(w.sandbox.asked.at(-1)?.connection, 2);
});

test("a ring queued behind an unanswered one keeps its own time limit when that one's ends", async (t) => {
  const service = await fakeApns({ maxStreams: 1 });
  const origin = await resetsReadApart(service);
  const w = await world({ timeoutMs: 1000, origins: { sandbox: origin, production: origin } });
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  service.answers(() => (service.asked.length === 1 ? "hold" : { status: 200 }));
  // The limits end when the test says, however slow the machine.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = w.apns.send(ringFrame());
  await reached(() => service.asked.length === 1, "the first ring is at the service");
  t.mock.timers.tick(600);
  const second = w.apns.send(ringFrame());
  t.mock.timers.tick(400);
  assert.equal(await first, RING_CODE.failed);
  assert.equal(await second, 0);
  await reached(() => service.closed() === 1, "the connection that was late has ended");
  assert.equal(await w.apns.send(ringFrame()), 0);
  assert.equal(service.asked.at(-1)?.connection, 2);
});

test("a connection that does not open is let go when its last ring's time limit ends, not the first's", async (t) => {
  const mute = await muteService(t);
  const w = await world({ timeoutMs: 1000, origins: mute.origins });
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = w.apns.send(ringFrame());
  await reached(() => mute.taken.length === 1, "the connection is taken");
  t.mock.timers.tick(600);
  let ended = false;
  const second = w.apns.send(ringFrame()).finally(() => (ended = true));
  t.mock.timers.tick(400);
  assert.equal(await first, RING_CODE.failed);
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(ended, false, "it has 600 ms left");
  t.mock.timers.tick(600);
  assert.equal(await second, RING_CODE.failed);
  assert.equal(w.lines.at(-1), "INFO relay: push sandbox: failed (timeout)");
  await reached(() => mute.taken[0]?.readableEnded === true, "it was let go");
});

test("a ring whose time limit ends before the connection opens never reaches Apple, one still waiting does", async (t) => {
  const late = await lateService(t);
  const w = await world({ timeoutMs: 1000, origins: late.origins });
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = w.apns.send(ringFrame());
  await reached(() => late.waiting.length === 1, "the connection is opening");
  t.mock.timers.tick(600);
  const ring = ringFrame();
  const second = w.apns.send(ring);
  t.mock.timers.tick(400);
  assert.equal(await first, RING_CODE.failed);
  late.open();
  assert.equal(await second, 0);
  await reached(() => late.service.closed() === 1, "the connection that was late has ended");
  assert.deepEqual(late.service.arrived, [`/3/device/${Buffer.from(ring.token).toString("hex")}`]);
  assert.equal(late.service.connections.length, 1);
});

test("close ends a ring that waits for its connection, and nothing of it is sent", async (t) => {
  const late = await lateService(t);
  const w = await world({ origins: late.origins });
  addKey(w.dir, "sandbox");
  // No time limit can end it.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = w.apns.send(ringFrame());
  await reached(() => late.waiting.length === 1, "the connection is opening");
  w.apns.close();
  assert.equal(await pending, RING_CODE.failed);
  late.open();
  await reached(() => late.service.closed() === 1, "the connection that opened after has ended");
  assert.deepEqual(late.service.arrived, []);
});

test("a ring on its way is not failed by a key stored meanwhile, and its connection ends after it", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  const old = addKey(w.dir, "sandbox");
  const first = w.apns.send(ringFrame());
  const rotated = addKey(w.dir, "sandbox", { keyId: "ROTATED123" });
  assert.deepEqual(await Promise.all([first, w.apns.send(ringFrame())]), [0, 0]);
  await until(() => w.sandbox.closed() === 1, "the old key's connection has ended", 10_000);
  assert.equal(w.sandbox.connections.length, 2);
  // Each is signed by the key it names, the one that waited for its connection too.
  const keys: Record<string, typeof old> = { [KEY_ID]: old, ROTATED123: rotated };
  for (const { headers } of w.sandbox.asked) {
    const jwt = decoded(headers.authorization);
    const key = keys[jwt.header.kid]?.publicKey;
    assert.ok(key, jwt.header.kid);
    assert.ok(verify("sha256", jwt.signed, { key, dsaEncoding: "ieee-p1363" }, jwt.signature));
  }
});

test("a service that takes the connection and never speaks is given up at the time limit", async (t) => {
  const { taken, origins } = await muteService(t);
  const w = await world({ timeoutMs: 300, origins });
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  assert.equal(await w.apns.send(ringFrame()), RING_CODE.failed);
  assert.equal(w.lines.at(-1), "INFO relay: push sandbox: failed (timeout)");
  assert.equal(taken.length, 1);
  await until(() => taken[0]?.readableEnded === true, "it was let go", 10_000);
});

test("a service that cannot be reached is failed, and tried again at the next ring", async (t) => {
  const nowhere = `http://127.0.0.1:${await freePort()}`;
  const w = await world({ origins: { sandbox: nowhere, production: nowhere } });
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  for (let i = 0; i < 2; i++) {
    assert.equal(await w.apns.send(ringFrame()), RING_CODE.failed);
    assert.equal(
      w.lines.at(-1),
      "INFO relay: push sandbox: failed (code=ECONNREFUSED syscall=connect)",
    );
  }
});

test("close ends the connections and the calls in flight, and nothing is opened after it", async () => {
  const w = await world();
  addKey(w.dir, "sandbox");
  await w.apns.send(ringFrame());
  w.sandbox.answers(() => "hold");
  const pending = w.apns.send(ringFrame());
  await until(() => w.sandbox.asked.length === 2, "the second ring is at the service", 10_000);
  w.apns.close();
  assert.equal(await pending, RING_CODE.failed);
  await until(() => w.sandbox.closed() === 1, "the connection has ended", 10_000);
  assert.equal(await w.apns.send(ringFrame()), RING_CODE.failed);
  assert.equal(w.sandbox.connections.length, 1);
});

test("the connection has TCP keepalive, so that one dropped on the way is found before it is needed", async (t) => {
  const keepAlive = t.mock.method(Socket.prototype, "setKeepAlive");
  const w = await world();
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  await w.apns.send(ringFrame());
  // This test's own connection: a socket another test left may be set too.
  const port = Number(new URL(w.sandbox.origin).port);
  const own = keepAlive.mock.calls.filter((c) => (c.this as Socket).remotePort === port);
  assert.deepEqual(
    own.map((c) => c.arguments),
    [[true, 30_000, 10_000, 3]],
  );
});

test("the largest envelope a ring can hold makes a payload within Apple's 4,096 bytes", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  assert.equal(await w.apns.send(ringFrame({ envelope: randomBytes(PUSH_ENVELOPE_MAX) })), 0);
  assert.ok(Buffer.byteLength(w.sandbox.asked[0]?.body as string) <= 4096);
});

test("a key file that cannot be used is failed with a warning, and sends nothing", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  for (const text of ["", "{", "null", JSON.stringify({ keyId: KEY_ID, topic: TOPIC })]) {
    writeFileSync(join(w.dir, "apns-sandbox.json"), text);
    assert.equal(await w.apns.send(ringFrame()), RING_CODE.failed, text);
    assert.match(w.lines.at(-1) as string, /^WARNING relay: push sandbox: failed \(the key file /);
  }
  assert.equal(w.sandbox.connections.length, 0);
});

test("a stored key is parsed once, and again only when its file's text changes", async (t) => {
  const w = await world();
  t.after(() => w.apns.close());
  addKey(w.dir, "sandbox");
  await w.apns.send(ringFrame());
  const parsed = t.mock.method(crypto, "createPrivateKey");
  syncBuiltinESMExports();
  t.after(() => {
    parsed.mock.restore();
    syncBuiltinESMExports();
  });
  for (let i = 0; i < 3; i++) assert.equal(await w.apns.send(ringFrame()), 0);
  assert.equal(parsed.mock.callCount(), 0);
  const file = join(w.dir, "apns-sandbox.json");
  const stored = readFileSync(file, "utf8");
  writeFileSync(file, stored.replace("PRIVATE KEY", "PRIVATE LOCK"));
  assert.equal(await w.apns.send(ringFrame()), RING_CODE.failed);
  assert.equal(parsed.mock.callCount(), 1);
  writeFileSync(file, stored);
  assert.equal(await w.apns.send(ringFrame()), 0);
  assert.equal(parsed.mock.callCount(), 1, "the one held is that text's");
});

test("the services are Apple's two and a call ends after 10 seconds", () => {
  assert.deepEqual(APNS_ORIGINS, {
    sandbox: "https://api.sandbox.push.apple.com",
    production: "https://api.push.apple.com",
  });
  assert.equal(APNS_TIMEOUT_MS, 10_000);
});
