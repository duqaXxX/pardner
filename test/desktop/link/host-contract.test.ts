/**
 * The rules of `LinkHost` that the Mac's implementation (`desktop/link-node/`) and the phone's both
 * pass (iPhone app design, M2). On the Mac a context is the link's process, so an ended context is a
 * dead process: what a live one is refused is checked by `contexts.test.ts` on a stand-in shell.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import fs, {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { join } from "node:path";
import { after, type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createServer, type TLSSocket } from "node:tls";
import { pathToFileURL } from "node:url";
import type { DialEvents, LinkPort, RelaySocket } from "../../../app/link/host.ts";
import { nodeLinkPort } from "../../../desktop/link-node/main.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { EXPORTER_LABEL } from "../../../src/protocol/labels.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import { makeCertificate } from "../../../src/relay/certificate.ts";
import { testHost } from "../../support/link-host.ts";
import { tempDirSync } from "../../support/temp.ts";
import { until } from "./driver-rig.ts";

const host = testHost();
const { crypto, disk } = host;
const folder = () => tempDirSync("pardner-test-host-");
const bytes = (...values: number[]) => Uint8Array.from(values);
/** A view of `inner` inside a longer array, as a caller may give one. */
const within = (inner: Uint8Array) => {
  const whole = new Uint8Array(inner.length + 7).fill(9);
  whole.set(inner, 3);
  return whole.subarray(3, 3 + inner.length);
};

/** `name` of a Node module throws `failure` until the test ends: what the machine cannot be made to do. */
function failing<T extends object>(t: TestContext, module: T, name: keyof T, code: string) {
  const mocked = t.mock.method(module, name as never, () => {
    throw Object.assign(new Error(code), { code });
  });
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
}

const closing: (() => void)[] = [];
after(() => {
  for (const close of closing.splice(0)) close();
});

/** A relay's side of the TLS: a P-256 key of its own, what it is sent and the bindings it exports. */
async function server() {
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
  const sockets = new Set<TLSSocket>();
  const listening = createServer(
    {
      key: pem,
      cert: makeCertificate(pem, createNodePlatform().random(16)),
      minVersion: "TLSv1.3",
    },
    (socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => sockets.delete(socket));
      socket.on("data", (data: Buffer) => got.push(data));
      bindings.push(socket.exportKeyingMaterial(32, EXPORTER_LABEL, Buffer.alloc(0)));
    },
  );
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", () => resolve()));
  closing.push(() => {
    for (const socket of sockets) socket.destroy();
    listening.close();
  });
  const port = (listening.address() as { port: number }).port;
  return { port, pin, got, bindings, sockets, sent: () => [...Buffer.concat(got)] };
}

/** One dial and what it told, in order. */
function dial(port: number, pin: Bytes, more: Partial<DialEvents> = {}) {
  const told: string[] = [];
  const binding: Bytes[] = [];
  const dialed = host.dial(
    { host: "127.0.0.1", port, pin, exporterLabel: EXPORTER_LABEL },
    {
      opened: (made) => {
        binding.push(made);
        told.push("opened");
      },
      received: (data) => {
        told.push("received");
        more.received?.(data);
      },
      closed: () => told.push("closed"),
      unpinned: (read) => told.push(`unpinned ${read}`),
      failed: () => told.push("failed"),
    },
  );
  assert.ok(dialed.is === "socket", "no socket");
  const socket: RelaySocket = dialed.socket;
  closing.push(() => socket.close());
  const tells = (what: string) =>
    until(
      () => told.includes(what),
      30,
      () => told.join(", "),
    );
  return { socket, told, binding, tells };
}

test("no callback runs inside the call that registered it", async () => {
  const { port, pin } = await server();
  const ran: string[] = [];
  const cancel = host.timer(0, () => ran.push("timer"));
  const stop = host.onNetworkUp(
    () => ran.push("changed"),
    () => ran.push("unread"),
  );
  const { told, tells } = dial(port, pin);
  assert.deepEqual([ran, told], [[], []]);
  await tells("opened");
  assert.deepEqual(ran, ["timer"]);
  cancel();
  stop();
});

test("a network read that fails is told after the call that found it, and not after its stop", async (t) => {
  failing(t, os, "networkInterfaces", "uv_interface_addresses");
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
  let unread = 0;
  const watch = () =>
    host.onNetworkUp(
      () => {},
      () => unread++,
    );
  const stop = watch();
  t.after(stop);
  assert.equal(unread, 0);
  await turn();
  assert.equal(unread, 1);
  stop();
  watch()(); // stopped before the call that found it could be told
  await turn();
  assert.equal(unread, 1);
});

test("a cancelled timer whose time had passed does not fire", async () => {
  let fired = false;
  const cancel = host.timer(1, () => {
    fired = true;
  });
  for (const end = host.monotonic() + 10; host.monotonic() < end; ) {
    // the thread is busy past the timer's time
  }
  cancel();
  await delay(20);
  assert.equal(fired, false);
});

test("a connection's writes and its end keep their order", async () => {
  const relay = await server();
  const { socket, told, tells } = dial(relay.port, relay.pin);
  await tells("opened");
  const written: number[] = [];
  for (const i of [1, 2, 3]) socket.send(bytes(i), () => written.push(i));
  await until(() => written.length === 3 && relay.sent().length === 3, 30);
  assert.deepEqual(
    [written, relay.sent()],
    [
      [1, 2, 3],
      [1, 2, 3],
    ],
  );
  for (const one of relay.sockets) one.end();
  await tells("closed");
  socket.send(bytes(4), () => written.push(4));
  await delay(50);
  assert.deepEqual(written, [1, 2, 3], "written on a closed connection");
  assert.equal(told.filter((what) => what === "closed").length, 1);
});

// Electron's structured clone is the only copy of a message on the Mac: the same object on each
// side of the port says that nothing wrote it as another form (`codec.ts` is the phone's).
test("the Mac's port hands each side's messages on unchanged, in order, bytes as bytes", () => {
  let emit: (event: { data: unknown }) => void = () => {};
  const posted: unknown[] = [];
  const port: LinkPort = nodeLinkPort({
    on: (_, listener) => {
      emit = listener;
    },
    postMessage: (message) => posted.push(message),
  });
  const received: unknown[] = [];
  port.listen((message) => received.push(message));
  const heard = [{ id: 1, file: bytes(1, 2, 3) }, { id: 2 }];
  for (const data of heard) emit({ data });
  assert.equal(received.length, 2);
  for (const [index, data] of heard.entries()) assert.equal(received[index], data);
  const said = [{ is: "a", key: bytes(4, 5) }, { is: "b" }];
  for (const message of said) port.post(message);
  assert.equal(posted.length, 2);
  for (const [index, message] of said.entries()) assert.equal(posted[index], message);
  assert.deepEqual([heard[0]?.file, said[0]?.key], [bytes(1, 2, 3), bytes(4, 5)]);
});

test("a view into a longer array writes its own bytes only, copied before the call returns", async () => {
  const dir = folder();
  const own = () => within(bytes(1, 2, 3));
  const read = (name: string) => [...readFileSync(join(dir, name))];

  assert.deepEqual(disk.writeAtomic(join(dir, "atomic"), own()), { is: "ok" });
  assert.deepEqual(read("atomic"), [1, 2, 3]);
  assert.deepEqual(disk.writeAt(join(dir, "atomic"), 3, own()), { is: "ok" });
  assert.deepEqual(read("atomic"), [1, 2, 3, 1, 2, 3]);
  assert.deepEqual(disk.createExclusive(join(dir, "new"), join(dir, "new.tmp"), own()), {
    is: "ok",
  });
  assert.deepEqual(read("new"), [1, 2, 3]);
  const got = disk.read(join(dir, "atomic"), 2);
  assert.ok(got.is === "ok");
  assert.deepEqual([[...got.bytes], got.bytes.byteOffset], [[1, 2], 0]);

  const relay = await server();
  let received: Bytes | undefined;
  const { socket, binding, tells } = dial(relay.port, relay.pin, {
    received: (data) => {
      received = data;
    },
  });
  await tells("opened");
  const sent = own();
  socket.send(sent);
  sent.fill(0); // the host took what it needed
  await until(() => relay.sent().length === 3, 30);
  assert.deepEqual(relay.sent(), [1, 2, 3]);
  for (const one of relay.sockets) one.write("hi");
  await tells("received");
  assert.deepEqual([binding[0]?.byteOffset, received?.byteOffset], [0, 0]);
});

test("the primitives read a view into a longer array as its own bytes", () => {
  const data = bytes(1, 2, 3, 4);
  const key = crypto.random(32);
  const nonce = crypto.random(12);
  const pair = crypto.p256Make();
  const peer = crypto.p256Make();
  const same = (of: (view: (inner: Uint8Array) => Bytes) => unknown) =>
    assert.deepEqual(
      of(within),
      of((inner) => inner),
    );
  same((view) => crypto.sha256(view(data)));
  same((view) => crypto.hmacSha256(view(key), view(data)));
  same((view) => crypto.hkdfSha256(view(key), view(data), 42));
  same((view) => crypto.p256PublicPoint(view(pair.sk)));
  same((view) => crypto.p256Agree(view(pair.sk), view(peer.pk)));
  same((view) => crypto.p256OnCurve(view(pair.pk)));
  same((view) => crypto.aesGcmSeal(view(key), view(nonce), view(data), view(data)));
  same((view) => crypto.utf8Decode(view(data)));
  const sealed = crypto.aesGcmSeal(key, nonce, data, data);
  same((view) => crypto.aesGcmOpen(view(key), view(nonce), view(data), view(sealed)));
  const signature = crypto.p256Sign({ sk: within(pair.sk), pk: within(pair.pk) }, within(data));
  assert.equal(crypto.p256Verify(within(pair.pk), within(data), within(signature)), true);
});

test("a folder is not taken through a link, with another mode, or twice", () => {
  const dir = folder();
  const path = join(dir, "data", "keys");
  const first = disk.takeFolder(path);
  assert.ok(first.is === "ok");
  assert.deepEqual(disk.takeFolder(path), { is: "busy" });
  first.folder.release();
  const again = disk.takeFolder(path);
  assert.ok(again.is === "ok");
  again.folder.release();

  mkdirSync(join(dir, "open"), { mode: 0o755 });
  chmodSync(join(dir, "open"), 0o755);
  assert.deepEqual(disk.takeFolder(join(dir, "open")), { is: "not-private" });
  symlinkSync(path, join(dir, "link"));
  assert.deepEqual(disk.takeFolder(join(dir, "link")), { is: "not-private" });
});

test("a create over a name, a write past the end and a failed write change nothing", () => {
  const dir = folder();
  const path = join(dir, "file");
  writeFileSync(path, "old");
  assert.deepEqual(disk.createExclusive(path, join(dir, "file.tmp"), bytes(1)), { is: "exists" });
  assert.deepEqual(disk.writeAt(path, 4, bytes(1)), { is: "past-end" });
  assert.deepEqual(readdirSync(dir), ["file"]);
  chmodSync(dir, 0o500); // no new file fits in it
  try {
    assert.equal(disk.writeAtomic(path, bytes(1)).is, "failed");
  } finally {
    chmodSync(dir, 0o700);
  }
  assert.equal(readFileSync(path, "utf8"), "old");
  assert.deepEqual(readdirSync(dir), ["file"]);
});

test("a new file is its owner's alone, and `writeAt` makes an absent one", () => {
  const dir = folder();
  assert.deepEqual(disk.writeAtomic(join(dir, "atomic"), bytes(1)), { is: "ok" });
  assert.deepEqual(disk.createExclusive(join(dir, "new"), join(dir, "new.tmp"), bytes(2)), {
    is: "ok",
  });
  assert.deepEqual(disk.writeAt(join(dir, "at"), 0, bytes(3)), { is: "ok" });
  for (const [name, content] of [
    ["atomic", 1],
    ["new", 2],
    ["at", 3],
  ] as const) {
    assert.equal(statSync(join(dir, name)).mode & 0o777, 0o600, name);
    assert.deepEqual([...readFileSync(join(dir, name))], [content], name);
  }
  // An offset past the start of an absent file is past its end: the file is there, empty.
  assert.deepEqual(disk.writeAt(join(dir, "none"), 1, bytes(1)), { is: "past-end" });
  assert.equal(statSync(join(dir, "none")).size, 0);
});

test("a create is flushed before it gets its name", (t) => {
  const dir = folder();
  failing(t, fs, "fsyncSync", "EIO");
  assert.deepEqual(disk.createExclusive(join(dir, "new"), join(dir, "new.tmp"), bytes(1)), {
    is: "failed",
    step: "write",
    code: "EIO",
  });
  assert.deepEqual(readdirSync(dir), []);
});

test("the pin of a dial is copied before the call returns", async () => {
  const relay = await server();
  const pin = within(relay.pin);
  const one = dial(relay.port, pin);
  pin.fill(0); // the host took what it needed
  await until(() => one.told.length > 0, 30);
  assert.deepEqual(one.told, ["opened"]);
  one.socket.close();
});

test("a relay's binding is its own; another pin and an early close end each connection once", async () => {
  const relay = await server();
  const one = dial(relay.port, relay.pin);
  await one.tells("opened");
  await until(() => relay.bindings.length === 1, 30);
  assert.equal(one.binding[0]?.length, 32);
  assert.deepEqual(Buffer.from(one.binding[0] as Bytes), relay.bindings[0]);

  const other = dial(relay.port, (await server()).pin);
  await other.tells("closed");
  const early = dial(relay.port, relay.pin);
  early.socket.close();
  await early.tells("closed");
  one.socket.close();
  one.socket.close();
  await one.tells("closed");
  await delay(50);
  assert.deepEqual(other.told, ["unpinned true", "closed"]);
  assert.deepEqual(early.told, ["closed"]);
  assert.deepEqual(one.told, ["opened", "closed"]);
});

test("a context that ended holds no folder and no connection", async () => {
  const relay = await server();
  const dir = join(folder(), "keys");
  const module = (name: string) =>
    JSON.stringify(pathToFileURL(join(import.meta.dirname, "../../../desktop/link-node", name)));
  const script = `
    import { nodeServices } from ${module("host.ts")};
    const host = nodeServices();
    const taken = host.disk.takeFolder(${JSON.stringify(dir)});
    host.timer(60_000, () => {});
    host.dial(
      {
        host: "127.0.0.1",
        port: ${relay.port},
        pin: Uint8Array.from(${JSON.stringify([...relay.pin])}),
        exporterLabel: ${JSON.stringify(EXPORTER_LABEL)},
      },
      { opened: () => process.stdout.write(taken.is), received() {}, closed() {}, unpinned() {}, failed() {} },
    );
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 30_000,
    killSignal: "SIGKILL",
  });
  try {
    const [said] = await once(child.stdout, "data");
    assert.equal(String(said), "ok");
    assert.deepEqual(disk.takeFolder(dir), { is: "busy" });
  } finally {
    child.kill("SIGKILL");
    if (child.exitCode === null && child.signalCode === null) await once(child, "exit");
  }
  await until(() => relay.sockets.size === 0, 30);
  const taken = disk.takeFolder(dir);
  assert.ok(taken.is === "ok");
  taken.folder.release();
});

test("a refused peer point or tag, caught, leaves the primitives working", () => {
  const pair = crypto.p256Make();
  const key = crypto.random(32);
  const nonce = crypto.random(12);
  const off = new Uint8Array(65).fill(1);
  off[0] = 4;
  assert.throws(() => crypto.p256Agree(pair.sk, off));
  assert.equal(crypto.p256Agree(pair.sk, pair.pk).length, 32);
  const sealed = crypto.aesGcmSeal(key, nonce, bytes(), bytes(5));
  sealed[0] = (sealed[0] as number) ^ 1;
  assert.throws(() => crypto.aesGcmOpen(key, nonce, bytes(), sealed));
  sealed[0] = (sealed[0] as number) ^ 1;
  assert.deepEqual([...crypto.aesGcmOpen(key, nonce, bytes(), sealed)], [5]);
});
