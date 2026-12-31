/**
 * The dial the bot and the app's link share (`src/relay-link/tls.ts`): TLS 1.3 only, no certificate
 * checked and nothing sent of its own, and the two exporters under the protocol's labels.
 */
import assert from "node:assert/strict";
import { createServer as tcpServer } from "node:net";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createServer, type SecureVersion, type TLSSocket } from "node:tls";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { EXPORTER_LABEL, RELAY_EXPORTER_LABEL } from "../../src/protocol/labels.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { makeCertificate } from "../../src/relay/certificate.ts";
import { type Dial, dialRelay } from "../../src/relay-link/tls.ts";

const platform = createNodePlatform();
const closing: (() => void)[] = [];
after(() => {
  for (const close of closing.splice(0)) close();
});

/** A TLS server with a key of its own, which says `greet` and keeps what it is sent. */
async function server(versions: { min?: SecureVersion; max?: SecureVersion } = {}) {
  const got: Buffer[] = [];
  const bindings: Buffer[] = [];
  const sockets: TLSSocket[] = [];
  const listening = createServer(
    {
      ...makeCertificate(platform.random(16)),
      minVersion: versions.min ?? "TLSv1.3",
      maxVersion: versions.max ?? "TLSv1.3",
    },
    (socket) => {
      sockets.push(socket);
      socket.on("error", () => {});
      socket.on("data", (data: Buffer) => got.push(data));
      for (const label of [EXPORTER_LABEL, RELAY_EXPORTER_LABEL])
        bindings.push(socket.exportKeyingMaterial(32, label, Buffer.alloc(0)));
      socket.write("greet");
    },
  );
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", () => resolve()));
  closing.push(() => {
    for (const socket of sockets) socket.destroy();
    listening.close();
  });
  const port = (listening.address() as { port: number }).port;
  return { port, got, bindings };
}

/** What a dial told, in order, with the `closed` it ends with. */
function dialled(host: string, port: number) {
  const told: string[] = [];
  const bindings: Bytes[] = [];
  const failures: Error[] = [];
  let end = () => {};
  let greet = () => {};
  const closed = new Promise<void>((resolve) => (end = resolve));
  const greeted = new Promise<void>((resolve) => (greet = resolve));
  const dial: Dial = {
    host,
    port,
    opened: (binding, relayBinding) => {
      bindings.push(binding, relayBinding);
      told.push("opened");
    },
    received: (bytes) => {
      told.push(`received ${Buffer.from(bytes).toString()}`);
      greet();
    },
    closed: () => {
      told.push("closed");
      end();
    },
    failed: (error) => failures.push(error),
  };
  const socket = dialRelay(dial);
  closing.push(() => socket.destroy());
  return { socket, told, bindings, failures, closed, greeted };
}

test("a relay opens with this connection's two exporters, reached by name", async () => {
  const relay = await server();
  const dial = dialled("localhost", relay.port);
  await dial.greeted;
  assert.deepEqual(dial.told, ["opened", "received greet"]);
  assert.deepEqual(
    dial.bindings,
    relay.bindings.map((b) => new Uint8Array(b)),
  );
  assert.deepEqual(
    dial.bindings.map((b) => b.length),
    [32, 32],
  );
  assert.notDeepEqual(dial.bindings[0], dial.bindings[1], "one label each");
  dial.socket.destroy();
  await dial.closed;
  assert.deepEqual(dial.failures, []);
});

// The relay proves itself in its `hello`, which the link reads (keys design 6): the dial sends nothing.
test("any certificate opens, and the dial sends nothing of its own", async () => {
  const relay = await server();
  const dial = dialled("127.0.0.1", relay.port);
  await dial.greeted;
  await delay(100);
  assert.deepEqual(relay.got, []);
  dial.socket.destroy();
  await dial.closed;
});

test("a relay that speaks no TLS 1.3 never opens", async () => {
  const relay = await server({ min: "TLSv1.2", max: "TLSv1.2" });
  const dial = dialled("127.0.0.1", relay.port);
  await dial.closed;
  assert.deepEqual(dial.told, ["closed"]);
});

test("a port nothing listens on ends once", async () => {
  const listening = tcpServer();
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", () => resolve()));
  const port = (listening.address() as { port: number }).port;
  await new Promise((resolve) => listening.close(resolve));
  const dial = dialled("127.0.0.1", port);
  await dial.closed;
  await delay(50);
  assert.deepEqual(dial.told, ["closed"]);
});

test("an exporter that cannot be made is a failure, and the connection ends", async () => {
  const relay = await server();
  const dial = dialled("127.0.0.1", relay.port);
  // Set before the handshake ends, on the dial's own socket.
  dial.socket.exportKeyingMaterial = () => {
    throw new Error("gone");
  };
  await dial.closed;
  assert.deepEqual(dial.told, ["closed"]);
  assert.deepEqual(
    dial.failures.map((error) => error.message),
    ["gone"],
  );
});
