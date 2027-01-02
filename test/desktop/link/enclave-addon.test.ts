/**
 * What the real addon answers on its own (`desktop/native/`), built for the run by `test/support/enclave-addon.ts`:
 * its arguments, its errors and the access control of the keys it makes. Skipped where the machine has no
 * Secure Enclave. The store's behaviour over it is `key-store.test.ts`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createECDH, createPublicKey, encapsulate, verify } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Addon } from "../../../desktop/link-node/enclave.ts";
import { builtAddon, enclaveAddon, NO_ENCLAVE, NOT_MACOS } from "../../support/enclave-addon.ts";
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
  const agreement = addon.makeAgreement().toString("latin1");
  assert.ok(!agreement.includes("dacl"));
  for (const made of [addon.makeMldsa(), addon.makeMlkem()]) {
    const text = made.toString("latin1");
    assert.ok(text.includes("osgn") && !text.includes("dacl"), "an ML key has the same");
  }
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
  assert.equal(source.match(/accessControl: access\(\)/g)?.length, 3, "every make uses it");
  assert.ok(!/userPresence|biometry|devicePasscode/.test(source), "no prompt is asked for");
});

test("an agreement is 32 bytes", { skip }, () => {
  const ak = addon.makeAgreement();
  const peer = createECDH("prime256v1");
  peer.generateKeys();
  assert.equal(addon.agree(ak, peer.getPublicKey()).length, 32);
});

const mlPublic = (raw: Buffer, asymmetricKeyType: "ml-dsa-65" | "ml-kem-768") =>
  createPublicKey({ key: raw, format: "raw-public", asymmetricKeyType });

test("an ML-DSA key of the enclave signs what node:crypto verifies, with an empty context", {
  skip,
}, () => {
  const blob = addon.makeMldsa();
  const publicKey = addon.mldsaPublic(blob);
  assert.equal(publicKey.length, 1952);
  for (const message of [Buffer.alloc(0), Buffer.from("message"), Buffer.alloc(100_000, 1)]) {
    const signature = addon.mldsaSign(blob, message);
    assert.equal(signature.length, 3309);
    assert.ok(verify(null, message, mlPublic(publicKey, "ml-dsa-65"), signature));
  }
});

test("an ML-KEM key of the enclave opens what node:crypto encapsulates to it", { skip }, () => {
  const blob = addon.makeMlkem();
  const publicKey = addon.mlkemPublic(blob);
  assert.equal(publicKey.length, 1184);
  const { sharedKey, ciphertext } = encapsulate(mlPublic(publicKey, "ml-kem-768"));
  assert.deepEqual(addon.mlkemDecapsulate(blob, ciphertext), sharedKey);
  // A ciphertext of the right length that was changed gives another secret (FIPS 203, implicit rejection).
  const changed = Buffer.from(ciphertext);
  changed[0] = (changed[0] as number) ^ 1;
  assert.notDeepEqual(addon.mlkemDecapsulate(blob, changed), sharedKey);
  for (const length of [0, 1087, 1089]) {
    assert.equal(
      code(() => addon.mlkemDecapsulate(blob, Buffer.alloc(length))),
      "fault",
      `${length}`,
    );
  }
});

// CryptoKit ends the process, with nothing to catch, when the enclave's blob of one algorithm is read
// as another's (measured 2026-12-30, macOS 27.3): each call below answers, and the process goes on.
test("a key of one algorithm given to another's call is a fault", { skip }, () => {
  const p256 = [addon.makeAgreement()];
  const dsa = addon.makeMldsa();
  const kem = addon.makeMlkem();
  const peer = createECDH("prime256v1");
  peer.generateKeys();
  const message = Buffer.from("m");
  const ciphertext = Buffer.alloc(1088);
  const calls: readonly [string, (blob: Buffer) => unknown, readonly Buffer[]][] = [
    ["publicKey", (blob) => addon.publicKey(blob), [dsa, kem]],
    ["agree", (blob) => addon.agree(blob, peer.getPublicKey()), [dsa, kem]],
    ["mldsaPublic", (blob) => addon.mldsaPublic(blob), [...p256, kem]],
    ["mldsaSign", (blob) => addon.mldsaSign(blob, message), [...p256, kem]],
    ["mlkemPublic", (blob) => addon.mlkemPublic(blob), [...p256, dsa]],
    ["mlkemDecapsulate", (blob) => addon.mlkemDecapsulate(blob, ciphertext), [...p256, dsa]],
  ];
  for (const [name, call, blobs] of calls) {
    for (const [index, blob] of [...blobs, Buffer.from("not a blob"), Buffer.alloc(0)].entries()) {
      assert.equal(
        code(() => call(blob)),
        "fault",
        `${name} ${index}`,
      );
    }
  }
});

// Fixed digests (node:crypto of Node 26.15.1): Electron's Node, which runs this file too, has no SHA-3.
// The lengths are around the sponge's rate of 136 bytes.
const SHA3_OF_FIVES = [
  [0, "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a"],
  [1, "3b0c4d506212cd7e7b88bc93b5b1811ab5de6796d2780e9de7378c87fe9a80a6"],
  [135, "62d49b9e0af835cdef6392775ba05f9c5367340e833844b333fafbcfca5c4b1e"],
  [136, "72127102e93af26aa06a3e096a4291d5b42049d61c5479d80540bfe279976545"],
  [137, "0e950fb40ad2cce4fada1ffca194c2081cca0772509209a82c05f9e9f6854dcb"],
  [100_000, "d27cbe6aa4babfcd52e1ab161b9acbc9108447dcbcf9e45667be380f834799f4"],
] as const;

test("SHA3-256 gives FIPS 202's digests, with no enclave", {
  skip: builtAddon() === undefined && NOT_MACOS,
}, () => {
  const sha3 = (data: Buffer) => (builtAddon() as Addon).sha3_256(data).toString("hex");
  assert.equal(
    sha3(Buffer.from("abc")),
    "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532",
  );
  for (const [length, digest] of SHA3_OF_FIVES) {
    // A view into a longer array, from its offset.
    assert.equal(sha3(Buffer.alloc(length + 3, 5).subarray(3)), digest, `${length}`);
  }
});

test("a wrong argument and a blob that is not one are a fault", {
  skip,
}, () => {
  const sk = addon.makeMldsa();
  assert.equal(
    code(() => (addon.mldsaSign as (a: unknown, b: unknown) => unknown)("text", sk)),
    "fault",
  );
  assert.equal(
    code(() => (addon.mldsaSign as (a: unknown) => unknown)(sk)),
    "fault",
  );
  assert.equal(
    code(() => (addon.publicKey as (a: unknown) => unknown)(3)),
    "fault",
  );
  assert.equal(
    code(() => addon.mldsaSign(Buffer.from("not a blob"), Buffer.from("m"))),
    "fault",
  );
  assert.equal(
    code(() => addon.excludeFromBackup("path" as unknown as Buffer)),
    "fault",
  );
  for (const call of ["sha3_256", "mldsaPublic", "mlkemPublic", "mldsaSign", "mlkemDecapsulate"]) {
    assert.equal(
      code(() => (addon as unknown as Record<string, (a: string) => unknown>)[call]?.("text")),
      "fault",
      call,
    );
  }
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
    addon.publicKey(Buffer.from("not a blob"));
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
  const root = tempDirSync("pardner-test-build-");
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
