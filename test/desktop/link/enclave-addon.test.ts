/**
 * What the real addon answers on its own (`desktop/native/`), built for the run by `test/support/enclave-addon.ts`:
 * its arguments, its errors and the access control of the keys it makes. Skipped where the machine has no
 * Secure Enclave, as the Swift tests are. The store's behaviour over it is `key-store.test.ts`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createECDH } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Addon } from "../../../desktop/link/key-store.ts";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { tempDirSync } from "../../support/temp.ts";

const real = enclaveAddon();
const skip = real === undefined && NO_ENCLAVE;
// A test that needs the enclave is skipped when there is none, so the stand-in is never called.
const addon = real as Addon;
const code = (call: () => unknown): string | undefined => {
  try {
    call();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
};

test("a key is made with an access control of its own, not the default one", { skip }, () => {
  // CryptoKit keeps no flag a program can read back, and the blob names no accessibility class. The blob
  // returned holds the access control as its `acl` entry: a key made with none has `dacl` there and no
  // `osgn`. Measured 2026-12-07, macOS 27.2 (blobs of 284 bytes with none, 324 with it); a failure here
  // after an OS update means reading the entry again, not dropping the check. The class and the flag
  // are pinned by the next test, on the source.
  const blob = addon.makeSigning().toString("latin1");
  assert.ok(blob.includes("osgn"), "the signing operation is in the access control");
  assert.ok(!blob.includes("dacl"), "the default access control is not the one in use");
  const agreement = addon.makeAgreement().toString("latin1");
  assert.ok(!agreement.includes("dacl"));
});

test("the source makes every key usable after the first unlock since boot, on this device, with no prompt", () => {
  // The class cannot be read from a key, so it is read where it is set: one access control, made with
  // `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` and `.privateKeyUsage` (no user presence, no
  // biometry: the app signs with no prompt) and used by both makes.
  const source = readFileSync(
    join(import.meta.dirname, "..", "..", "..", "desktop", "native", "keystore.swift"),
    "utf8",
  );
  const calls = source.match(/SecAccessControlCreateWithFlags\([^)]*\)/g) ?? [];
  assert.equal(calls.length, 1, "one access control is made");
  assert.match(
    calls[0] as string,
    /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, \.privateKeyUsage,/,
  );
  assert.equal(source.match(/accessControl: access\(\)/g)?.length, 2, "both makes use it");
  assert.ok(!/userPresence|biometry|devicePasscode/.test(source), "no prompt is asked for");
});

test("a signature is 64 bytes, and an agreement is 32, whatever the call", { skip }, () => {
  const sk = addon.makeSigning();
  assert.equal(addon.sign(sk, Buffer.alloc(0)).length, 64);
  assert.equal(addon.sign(sk, Buffer.alloc(100_000)).length, 64);
  const ak = addon.makeAgreement();
  const peer = createECDH("prime256v1");
  peer.generateKeys();
  assert.equal(addon.agree(ak, peer.getPublicKey()).length, 32);
});

test("a wrong argument and a blob that is not one are a fault", {
  skip,
}, () => {
  const sk = addon.makeSigning();
  assert.equal(
    code(() => (addon.sign as (a: unknown, b: unknown) => unknown)("text", sk)),
    "fault",
  );
  assert.equal(
    code(() => (addon.sign as (a: unknown) => unknown)(sk)),
    "fault",
  );
  assert.equal(
    code(() => (addon.publicKey as (a: unknown, b: unknown) => unknown)(sk, 3)),
    "fault",
  );
  assert.equal(
    code(() => addon.sign(Buffer.from("not a blob"), Buffer.from("m"))),
    "fault",
  );
  assert.equal(
    code(() => addon.excludeFromBackup("path" as unknown as Buffer)),
    "fault",
  );
});

test("a point that is not on the curve is `bad-peer`, whatever the blob is", { skip }, () => {
  const ak = addon.makeAgreement();
  const offCurve = Buffer.concat([
    Buffer.from([4]),
    Buffer.alloc(31),
    Buffer.from([1]),
    Buffer.alloc(31),
    Buffer.from([1]),
  ]);
  assert.equal(
    code(() => addon.agree(ak, offCurve)),
    "bad-peer",
  );
  assert.equal(
    code(() => addon.agree(ak, Buffer.alloc(65))),
    "bad-peer",
  );
  assert.equal(
    code(() => addon.agree(Buffer.from("not a blob"), offCurve)),
    "bad-peer",
  );
});

test("an error names no key and no path", { skip }, () => {
  try {
    addon.sign(Buffer.from("not a blob"), Buffer.from("m"));
    assert.fail("accepted");
  } catch (error) {
    const message = (error as Error).message;
    assert.match(
      message,
      /^the Secure Enclave key store failed \([A-Za-z.]+ (code -?\d+|status -?\d+)\)$/,
    );
  }
});

test("a path that is not there cannot be excluded from backup", { skip }, () => {
  assert.equal(
    code(() => addon.excludeFromBackup(Buffer.from("/nonexistent/pardner-no-such-folder"))),
    "fault",
  );
});

test("the build stops with a sentence when the node on PATH ships no Node-API headers, and builds nothing", {
  skip: process.platform === "win32",
}, () => {
  const root = tempDirSync("pardner-build-");
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "node"), "#!/bin/sh\n");
  chmodSync(join(root, "bin", "node"), 0o755);
  const out = join(root, "out");
  const build = join(import.meta.dirname, "..", "..", "..", "desktop", "native", "build.sh");
  const ran = spawnSync("/bin/sh", [build, out], {
    env: { PATH: `${join(root, "bin")}:/usr/bin:/bin` },
    encoding: "utf8",
    timeout: 300_000,
  });
  assert.equal(ran.status, 1);
  assert.match(ran.stderr, /node_api\.h is missing/);
  assert.equal(existsSync(out), false, "nothing was built");
});
