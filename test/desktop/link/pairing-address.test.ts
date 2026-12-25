/**
 * `pairing:change-relay` (connection notices design 4.3)
 * and the form's address and key checks.
 */
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readJoinValues, readRelay } from "../../../app/link/relay-address.ts";
import { nodePrimitives } from "../../../src/platform-node/primitives.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { relayAddress } from "../../../src/relay-address.ts";
import { fill } from "./driver-rig.ts";
import { launched, RELAY_KEY, type Rig, refused, rig, stored } from "./pairing-rig.ts";

const paired = () => launched({ keys: true, state: stored("paired") });
const change = (r: Rig, address: string) => r.table["pairing:change-relay"]({ address }, 1);
const at = (r: Rig) => relayAddress(r.load()?.relay as never);

test("a new address is kept and the connection starts again on it, with the same key", async () => {
  const r = await paired();
  const first = r.link();
  assert.deepEqual(await change(r, "relay2.example:9443"), {});
  assert.equal(first.stopped, true);
  assert.equal(r.links.length, 2);
  assert.equal(r.link().started, true);
  assert.deepEqual(r.link().options.endpoint, {
    host: "relay2.example",
    port: 9443,
    pin: RELAY_KEY,
  });
  assert.equal(at(r), "relay2.example:9443");
  assert.deepEqual(r.core.state()?.relay, r.load()?.relay, "later writes start from it");
  assert.equal(r.last("link:light"), "reconnecting");
  assert.deepEqual(r.phase(), { is: "paired" });
  assert.deepEqual(r.last("link:relay"), {
    reachable: true,
    relay: { address: "relay2.example:9443", key: toHex(RELAY_KEY) },
  });
});

test("the same address does nothing, with blanks around it or in another letter case", async () => {
  const r = await paired();
  for (const same of ["relay.example:8443", "  relay.example:8443\n", "RELAY.Example:8443"])
    assert.deepEqual(await change(r, same), {});
  assert.equal(r.links.length, 1);
  assert.equal(r.link().stopped, false);
  await change(r, "Relay2.EXAMPLE:9443");
  assert.equal(at(r), "relay2.example:9443", "kept lowercased");
  await change(r, "relay2.EXAMPLE:9443");
  assert.equal(r.links.length, 2);
});

test("an IPv6 address is kept in brackets and left as typed, and the ports at both ends are taken", async () => {
  const r = await paired();
  await change(r, " [::1]:9443 ");
  assert.equal(r.link().options.endpoint.host, "::1");
  assert.equal(at(r), "[::1]:9443");
  await change(r, "[2001:DB8::A]:9443");
  assert.equal(at(r), "[2001:DB8::A]:9443");
  await change(r, "relay2.example:65535");
  assert.equal(r.load()?.relay.port, 65535);
  await change(r, "relay2.example:1");
  assert.equal(r.load()?.relay.port, 1);
});

const BAD = [
  "",
  "   ",
  "relay.example",
  "relay.example:0",
  "relay.example:65536",
  "relay.example:-1",
  "relay.example:+1",
  "https://relay.example:8443",
  "wss://h:1",
  "relay.example:8443/",
  "relay.example:8443/path",
  "re lay.example:8443",
  "h :80",
  "h..x:80",
  "[::1]",
  "[::1]8443",
  "[::1]:",
  "[h]:80",
  "[not-an-address]:8443",
  "::1:8443",
  "fe80::1:8443",
  "relay.example:8443:1",
  "-relay.example:8443",
  "relay-.example:8443",
  ":8443",
  "rélay.example:8443",
];

test("an address that does not read changes nothing", async () => {
  const r = await paired();
  for (const text of BAD) assert.deepEqual(await change(r, text), { refused: "address" }, text);
  assert.equal(r.links.length, 1);
  assert.equal(at(r), "relay.example:8443");
});

test("the form takes host:port and a bracketed IPv6 address, and a P-256 point as the key", () => {
  const key = toHex(RELAY_KEY);
  for (const [text, host, port] of [
    ["relay.example:8443", "relay.example", 8443],
    ["10.0.0.5:1", "10.0.0.5", 1],
    ["[::1]:65535", "::1", 65535],
    ["localhost:80", "localhost", 80],
  ] as const)
    assert.deepEqual(readRelay(nodePrimitives, text, key), { host, port, key: RELAY_KEY });
  assert.deepEqual(readRelay(nodePrimitives, "h:1", ` ${key.toUpperCase()}\n`), {
    host: "h",
    port: 1,
    key: RELAY_KEY,
  });
  for (const text of BAD) assert.equal(readRelay(nodePrimitives, text, key), "address", text);
  for (const bad of [
    "",
    key.slice(0, -2),
    `${key}00`,
    `04${"00".repeat(64)}`, // not on the curve
    `06${key.slice(2)}`, // another encoding of a point
    "zz".repeat(65),
  ])
    assert.equal(readRelay(nodePrimitives, "h:1", bad), "relayKey", bad);
});

test("the three values of a join read as one, and the first field that does not read is named", () => {
  const good = { address: "h:1", relayKey: toHex(RELAY_KEY), person: "9F".repeat(32) };
  const read = (change: Partial<typeof good>) =>
    readJoinValues(nodePrimitives, { ...good, ...change });
  assert.deepEqual(read({ person: ` ${good.person}\n` }), {
    relay: { host: "h", port: 1, key: RELAY_KEY },
    person: new Uint8Array(32).fill(0x9f),
  });
  assert.equal(read({ address: "h", relayKey: "", person: "" }), "address");
  assert.equal(read({ relayKey: "04", person: "" }), "relayKey");
  for (const person of ["", "9f".repeat(31), "9f".repeat(33), "zz".repeat(32)])
    assert.equal(read({ person }), "person", person);
});

test("a Mac that is not paired refuses and writes nothing", async () => {
  const r = rig({ keys: true, state: stored("paired") });
  assert.deepEqual(await change(r, "relay2.example:9443"), { refused: "notReady" });
  await r.pairing.launch();
  r.link().emit(refused(1));
  await r.wait((p) => p.is === "removed");
  assert.deepEqual(await change(r, "relay2.example:9443"), { refused: "notReady" });
  assert.equal(at(r), "relay.example:8443");
});

test("a change waiting for its turn does nothing once the Mac is removed", async () => {
  const r = await paired();
  let release!: () => void;
  r.link().stopGate = new Promise((resolve) => {
    release = resolve;
  });
  const first = change(r, "relay2.example:9443"); // inside the queue, held at the old connection's stop
  await r.handled();
  const second = change(r, "relay3.example:7443");
  r.core.setPhase({ is: "removed" }); // a removal that came in the gap
  release();
  assert.deepEqual(await first, { refused: "notReady" });
  assert.deepEqual(await second, { refused: "notReady" });
  assert.deepEqual(r.phase(), { is: "removed" });
  assert.equal(at(r), "relay2.example:9443", "the one that waited wrote nothing");
  assert.equal(r.links.length, 1, "neither started a connection");
});

test("an address that cannot be written throws, and the connection stays as it was", async () => {
  const r = await paired();
  const folder = join(r.data, "pairing");
  chmodSync(folder, 0o500);
  try {
    await assert.rejects(async () => change(r, "relay2.example:9443"));
  } finally {
    chmodSync(folder, 0o700);
  }
  const phase = r.phase();
  assert.match((phase as { advice: string }).advice, /^Pardner could not save the pairing: /);
  assert.equal(at(r), "relay.example:8443");
  assert.equal(r.links.length, 1);
  assert.equal(r.link().stopped, false);
});

test("a connection that does not start is a fault whose Retry reads the address from the file", async () => {
  const r = await paired();
  r.failing.connect = new Error("refused");
  await assert.rejects(async () => change(r, "relay2.example:9443"), /refused/);
  assert.match(
    (r.phase() as { advice: string }).advice,
    /^Pardner could not connect to the relay: /,
  );
  assert.equal(at(r), "relay2.example:9443");
  delete r.failing.connect;
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.deepEqual(r.phase(), { is: "paired" });
  assert.equal(r.link().options.endpoint.host, "relay2.example");
});

test("what waits to be sent is the new connection's: the link store is the keys' and the relay key's", async () => {
  const r = await paired();
  const { identity } = r.link().options.store;
  const outbox = {
    pending: null,
    channels: [
      { channel: fill(5), items: [{ name: fill(2, 16), kind: 1, content: "hello", files: [] }] },
    ],
    faults: [],
  };
  r.link().options.store.writeOutbox(outbox);
  await change(r, "relay2.example:9443");
  assert.deepEqual(r.link().options.store.identity, identity);
  assert.deepEqual(r.link().options.store.loadOutbox(), outbox);
});
