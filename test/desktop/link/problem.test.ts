/**
 * The errors a screen can show (P1 design 2.5), the cases on the key
 * store's error wording among them, against the errors Node and the link throw.
 * The system errors are made by the system, not by hand.
 */
import assert from "node:assert/strict";
import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { type AddressInfo, connect, createServer, type NetConnectOpts } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { connect as tlsConnect } from "node:tls";
import { LinkStoreMismatch, StoreClaimed } from "../../../app/link/link-store.ts";
import { PairingFault, PairingStateRefused } from "../../../app/link/pairing-store.ts";
import {
  clause,
  EntryRefused,
  ProtocolFault,
  RecoveryRefused,
  reason,
  sentence,
} from "../../../app/link/problem.ts";
import { StoreBusy, StoreError } from "../../../app/link/store-disk.ts";
import { RenamedOnly } from "../../../src/platform-js/key-files.ts";
import { KeyStoreFault } from "../../../src/platform-js/key-store.ts";
import { testHost } from "../../support/link-host.ts";

const HOST = testHost();

const failureOf = (act: () => unknown): unknown => {
  try {
    act();
  } catch (error) {
    return error;
  }
  return assert.fail("nothing was thrown");
};

/** A port of this machine nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

async function refusedBy(options: NetConnectOpts): Promise<unknown> {
  const socket = connect(options);
  const [error] = await once(socket, "error");
  socket.destroy();
  return error;
}

/** What Node's TLS says to a server that speaks no TLS. */
async function tlsFailure(): Promise<unknown> {
  const server = createServer((socket) => socket.end("this is no TLS\r\n")).listen(0, "127.0.0.1");
  await once(server, "listening");
  const socket = tlsConnect({ host: "127.0.0.1", port: (server.address() as AddressInfo).port });
  const [error] = await once(socket, "error");
  socket.destroy();
  server.close();
  return error;
}

const missing = () => failureOf(() => readFileSync("/nowhere/private-name"));

test("every error reads as a clause", async () => {
  const errors: unknown[] = [
    new ProtocolFault("the link answered neither a result nor a refusal"),
    "bad-input",
    "no-such-key",
    "key-exists",
    "open-failed",
    "io-failed",
    "invalid",
    "bad-character",
    "wrong-length",
    "out-of-range",
    "wrong-check",
    new KeyStoreFault("a key blob is empty"),
    new EntryRefused("no-such-key"),
    new RecoveryRefused("key-exists"),
    new StoreError("the store's folder cannot be created (EACCES)"),
    new StoreBusy(),
    new StoreClaimed(),
    new PairingFault("not an object"),
    new PairingStateRefused("the pairing state would not read back: no relay"),
    new LinkStoreMismatch("the link's store belongs to other keys or another relay"),
    new RenamedOnly(),
    await refusedBy({ host: "127.0.0.1", port: await closedPort() }),
    await tlsFailure(),
    missing(),
    new TypeError("x is not a function"),
    "some-other-word",
    undefined,
    null,
    Object.create(null),
  ];
  for (const error of errors) {
    const words = reason(HOST, error);
    assert.ok(words.includes(" "), `${words} is a code, not words`);
    assert.ok(!words.endsWith("."), `${words}: the sentence around it ends it`);
    assert.ok(
      words.startsWith("Pardner") || words[0] === words[0]?.toLowerCase(),
      `${words}: it follows a colon`,
    );
  }
});

test("the sentences are the frozen app's", () => {
  const cases: [unknown, string][] = [
    [new ProtocolFault("a throw"), "Pardner's protocol code stopped (a throw)"],
    ["bad-input", "the system's cryptography refused a value"],
    ["no-such-key", "a key this Mac needs is missing"],
    ["key-exists", "a key of that name already exists on this Mac"],
    ["open-failed", "a sealed value did not open"],
    ["io-failed", "the disk could not be read or written"],
    [new RenamedOnly(), "the disk could not be read or written"],
    ["invalid", "a message was too large or malformed for the relay"],
    ["wrong-length", "the recovery key has the wrong number of characters"],
    ["bad-character", "the recovery key holds a character it never uses"],
    ["out-of-range", "the recovery key does not check out: a character is mistyped"],
    ["wrong-check", "the recovery key does not check out: a character is mistyped"],
    [
      new EntryRefused("no-such-key"),
      "the protocol code refused to sign the entry (a key this Mac needs is missing)",
    ],
    [new EntryRefused("busy"), "the protocol code refused to sign the entry (busy)"],
    [
      new RecoveryRefused("key-exists"),
      "the recovery key could not be used (a key of that name already exists on this Mac)",
    ],
    [new RecoveryRefused("constructor"), "the recovery key could not be used (constructor)"],
    [new StoreBusy(), "another copy of Pardner is running and holds the store"],
    [new PairingFault("Another version"), "the pairing file does not read: Another version"],
  ];
  for (const [error, words] of cases) assert.equal(reason(HOST, error), words);
});

test("a network error says what the connection met, never an address", async () => {
  const port = await closedPort();
  const refused = "the connection failed (connection refused)";
  assert.equal(reason(HOST, await refusedBy({ host: "127.0.0.1", port })), refused);
  // Two addresses of one name, both refused: Node gives one `AggregateError` of the two.
  const both = await refusedBy({
    host: "relay.example",
    port,
    autoSelectFamily: true,
    lookup: (_host, _options, done) =>
      done(null, [
        { address: "127.0.0.1", family: 4 },
        { address: "::1", family: 6 },
      ]),
  });
  assert.ok(both instanceof AggregateError);
  assert.equal(reason(HOST, both), refused);
  const unknown = await lookup("relay.invalid").then(
    () => assert.fail("a name under .invalid resolved"),
    (error: unknown) => error,
  );
  assert.equal(reason(HOST, unknown), "the relay's address could not be found");
  assert.match(
    reason(HOST, await tlsFailure()),
    /^the secure connection to the relay failed \(TLS status [A-Z_0-9]+\)$/,
  );
});

test("a system error gives the system's sentence, never the dump with its path", () => {
  const error = missing();
  assert.match((error as Error).message, /private-name/);
  assert.equal(reason(HOST, error), "no such file or directory");
  const foreign = Object.assign(new Error("EWHAT at /nowhere"), { errno: -99999, code: "EWHAT" });
  assert.equal(reason(HOST, foreign), "a system error (EWHAT -99999)");
});

test("an error of no kind the link knows is named by its kind alone", () => {
  assert.equal(reason(HOST, new TypeError("secret bytes 0a0b")), "an unexpected error (TypeError)");
  assert.equal(
    reason(HOST, new AggregateError([], "secret")),
    "an unexpected error (AggregateError)",
  );
  assert.equal(reason(HOST, "some-other-word"), "an unexpected error (string)");
  assert.equal(reason(HOST, undefined), "an unexpected error (undefined)");
});

test("the key store's fault is worded as the store wrote it", () => {
  for (const words of [
    "the Secure Enclave key store failed (com.apple.CryptoKit code 3)",
    "the Secure Enclave key store failed (CryptoKit status -25293)",
    "the Secure Enclave key store failed (an error occurred while reading)",
  ]) {
    assert.equal(reason(HOST, new KeyStoreFault(words)), words);
  }
});

test("a clause has no capital, no full stop and no padding, except an acronym or Pardner", () => {
  const cases: [string, string][] = [
    ["  No space left on device.\n", "no space left on device"],
    ["SSL error", "SSL error"],
    ["Pardner cannot open it", "Pardner cannot open it"],
    ["A", "a"],
    ["", ""],
    ["...", ".."],
    ["Écriture refusée.", "écriture refusée"],
  ];
  for (const [text, expected] of cases) assert.equal(clause(text), expected, JSON.stringify(text));
});

test("a sentence names what failed, the reason and the next step", () => {
  assert.equal(
    sentence(HOST, "Setup could not finish", "io-failed", "Try again."),
    "Setup could not finish: the disk could not be read or written. Try again.",
  );
  assert.equal(
    sentence(HOST, "Setup could not finish", new StoreBusy(), "Try again."),
    "Setup could not finish: another copy of Pardner is running and holds the store. Quit the other copy of Pardner, then open this one again.",
    "the step only one fix helps replaces the screen's own",
  );
});

test("no file of the link puts a raw error into a text", () => {
  const folder = join(import.meta.dirname, "..", "..", "..", "app", "link");
  const files = readdirSync(folder).filter((f) => f.endsWith(".ts") && f !== "problem.ts");
  assert.ok(files.length > 0);
  const raw = /\$\{\s*(error|err|e)\s*\}|String\(\s*(error|err|e)\s*\)|\b(error|err|e)\.toString\(/;
  for (const file of files) {
    const lines = readFileSync(join(folder, file), "utf8").split("\n");
    for (const [number, line] of lines.entries()) {
      assert.ok(
        !raw.test(line),
        `${file}:${number + 1} puts a raw error into a text: use reason()`,
      );
    }
  }
});

test("a peer that closes during the handshake is a connection that failed", () => {
  const closed = Object.assign(new Error("Client network socket disconnected"), {
    code: "ECONNRESET",
  });
  assert.equal(reason(HOST, closed), "the connection failed (ECONNRESET)");
});
