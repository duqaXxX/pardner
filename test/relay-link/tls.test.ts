/**
 * The dial the bot and the app's link share (`src/relay-link/tls.ts`): TLS 1.3 only, the relay's key
 * compared with the pin before a byte is sent, and the exporter under the protocol's label.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createServer as tcpServer } from "node:net";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createServer, type SecureVersion, type TLSSocket } from "node:tls";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { EXPORTER_LABEL } from "../../src/protocol/labels.ts";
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
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" });
  const pin = new Uint8Array(
    Buffer.concat([
      Buffer.of(4),
      Buffer.from(jwk.x ?? "", "base64url"),
      Buffer.from(jwk.y ?? "", "base64url"),
    ]),
  );
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const got: Buffer[] = [];
  const bindings: Buffer[] = [];
  const sockets: TLSSocket[] = [];
  const listening = createServer(
    {
      key: pem,
      cert: makeCertificate(pem, platform.random(16)),
      minVersion: versions.min ?? "TLSv1.3",
      maxVersion: versions.max ?? "TLSv1.3",
    },
    (socket) => {
      sockets.push(socket);
      socket.on("error", () => {});
      socket.on("data", (data: Buffer) => got.push(data));
      bindings.push(socket.exportKeyingMaterial(32, EXPORTER_LABEL, Buffer.alloc(0)));
      socket.write("greet");
    },
  );
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", () => resolve()));
  closing.push(() => {
    for (const socket of sockets) socket.destroy();
    listening.close();
  });
  const port = (listening.address() as { port: number }).port;
  return { port, pin, got, bindings };
}

/** What a dial told, in order, with the `closed` it ends with. */
function dialled(host: string, port: number, pin: Bytes) {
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
    pin,
    opened: (binding) => {
      bindings.push(binding);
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
    unpinned: (read) => told.push(`unpinned ${read}`),
    failed: (error) => failures.push(error),
  };
  const socket = dialRelay(dial);
  closing.push(() => socket.destroy());
  return { socket, told, bindings, failures, closed, greeted };
}

test("a relay with the pinned key opens, with this connection's exporter, reached by name", async () => {
  const relay = await server();
  const dial = dialled("localhost", relay.port, relay.pin);
  await dial.greeted;
  assert.deepEqual(dial.told, ["opened", "received greet"]);
  assert.deepEqual(dial.bindings[0], new Uint8Array(relay.bindings[0] as Buffer));
  assert.equal(dial.bindings[0]?.length, 32);
  dial.socket.destroy();
  await dial.closed;
  assert.deepEqual(dial.failures, []);
});

test("a key that is not the pin is refused before a byte is sent", async () => {
  const relay = await server();
  const other = await server();
  const dial = dialled("127.0.0.1", relay.port, other.pin);
  await dial.closed;
  await delay(100);
  assert.deepEqual(dial.told, ["unpinned true", "closed"]);
  assert.deepEqual(relay.got, [], "nothing reached a relay whose key is not the pinned one");
});

test("a relay that speaks no TLS 1.3 never opens", async () => {
  const relay = await server({ min: "TLSv1.2", max: "TLSv1.2" });
  const dial = dialled("127.0.0.1", relay.port, relay.pin);
  await dial.closed;
  assert.deepEqual(dial.told, ["closed"]);
});

test("a port nothing listens on ends once, with no word of a key", async () => {
  const listening = tcpServer();
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", () => resolve()));
  const port = (listening.address() as { port: number }).port;
  await new Promise((resolve) => listening.close(resolve));
  const dial = dialled("127.0.0.1", port, new Uint8Array(65).fill(4));
  await dial.closed;
  await delay(50);
  assert.deepEqual(dial.told, ["closed"]);
});

test("an exporter that cannot be made is a failure, and the connection ends", async () => {
  const relay = await server();
  const dial = dialled("127.0.0.1", relay.port, relay.pin);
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
