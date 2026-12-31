/**
 * The Secure Enclave key store (the wording of
 * an error is `problem.test.ts`'s) over scratch folders only: nothing here touches the
 * keychain, and no key needs a prompt. Each test runs twice: over the fake addon (`test/support/fake-enclave.ts`,
 * which is `node:crypto`, so the folder, the names and the writes are tried on every machine) and over the
 * real addon, skipped where the machine has no Secure Enclave. What only the enclave answers is tried by the real addon's own file (`enclave-addon.test.ts`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createECDH, createPublicKey, verify as mldsaVerify } from "node:crypto";
import fs, {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, mock, test } from "node:test";
import { SecureEnclaveKeyStore } from "../../../app/link/key-store.ts";
import { StoreBusy, StoreError } from "../../../app/link/store-disk.ts";
import type { Addon } from "../../../desktop/link-node/enclave.ts";
import { createHpke } from "../../../src/platform-js/hpke.ts";
import { KeyStoreFault } from "../../../src/platform-js/key-store.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { nodePrimitives } from "../../../src/platform-node/primitives.ts";
import type { Result } from "../../../src/protocol/result.ts";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { testHost } from "../../support/link-host.ts";

const { seal } = createHpke(nodePrimitives);

const roots: string[] = [];
const stores: SecureEnclaveKeyStore[] = [];
const text = (s: string) => new TextEncoder().encode(s);
const offCurve = Buffer.concat([
  Buffer.from([4]),
  Buffer.alloc(31),
  Buffer.from([1]),
  Buffer.alloc(31),
  Buffer.from([1]),
]);

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) {
    try {
      chmodSync(join(root, "keys"), 0o700);
    } catch {}
    rmSync(root, { recursive: true, force: true });
  }
});

function value<T>(result: Result<T>): T {
  assert.ok(result.ok, result.ok ? "" : result.error);
  return result.value;
}
const refused = (result: Result<unknown>, error: string, what = "") =>
  assert.deepEqual(result, { ok: false, error }, what);

function verifies(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  const key = createPublicKey({
    key: publicKey,
    format: "raw-public",
    asymmetricKeyType: "ml-dsa-65",
  });
  return mldsaVerify(null, message, key, signature);
}

/** The addon's calls as plain properties: the real one's are not enumerable, so a spread copies none. */
const over = (addon: Addon): Addon => ({
  available: () => addon.available(),
  makeAgreement: () => addon.makeAgreement(),
  makeMldsa: () => addon.makeMldsa(),
  makeMlkem: () => addon.makeMlkem(),
  mldsaPublic: (blob) => addon.mldsaPublic(blob),
  mlkemPublic: (blob) => addon.mlkemPublic(blob),
  mldsaSign: (blob, message) => addon.mldsaSign(blob, message),
  mlkemDecapsulate: (blob, ciphertext) => addon.mlkemDecapsulate(blob, ciphertext),
  sha3_256: (data) => addon.sha3_256(data),
  publicKey: (blob) => addon.publicKey(blob),
  agree: (blob, peer) => addon.agree(blob, peer),
  excludeFromBackup: (path) => addon.excludeFromBackup(path),
});

const engines: { name: string; addon: () => Addon | undefined; real: boolean }[] = [
  { name: "fake addon", addon: () => fakeAddon(), real: false },
  { name: "Secure Enclave", addon: enclaveAddon, real: true },
];

for (const engine of engines) {
  describe(engine.name, () => {
    const addon = engine.addon();
    const skip = addon === undefined && NO_ENCLAVE;
    const scratch = () => {
      const root = mkdtempSync(join(tmpdir(), "pardner-test-keys-"));
      roots.push(root);
      return join(root, "keys");
    };
    const open = (folder = scratch(), over: Addon | undefined = addon) => {
      const store = new SecureEnclaveKeyStore(testHost(over as Addon), folder);
      stores.push(store);
      return { store, folder, platform: createNodePlatform(undefined, { keyStore: store }) };
    };

    test("make, sign, verify: the signing key is ML-DSA-65, and node:crypto verifies it", {
      skip,
    }, () => {
      const { store } = open();
      const publicKey = value(store.make("device", "sign"));
      assert.equal(publicKey.length, 1952);
      const message = text("hello");
      const signature = value(store.sign("device", message));
      assert.equal(signature.length, 3309);
      assert.deepEqual(value(store.publicKey("device")), publicKey);
      assert.equal(verifies(publicKey, message, signature), true);
      assert.equal(verifies(publicKey, text("other"), signature), false);
    });

    test("the agreement equals node:crypto's, and a point off the curve is open-failed", {
      skip,
    }, () => {
      const { store } = open();
      const publicKey = value(store.make("device", "p256-receive"));
      assert.equal(publicKey.length, 65);
      const peer = createECDH("prime256v1");
      peer.generateKeys();
      const shared = value(store.agree("device", peer.getPublicKey()));
      assert.equal(shared.length, 32);
      assert.deepEqual(Buffer.from(shared), peer.computeSecret(publicKey));
      refused(store.agree("device", offCurve), "open-failed");
      refused(store.agree("device", new Uint8Array(3)), "open-failed");
      refused(store.agree("absent", peer.getPublicKey()), "no-such-key");
    });

    test("a seal made by node:crypto opens by name through the platform", { skip }, () => {
      const { store, platform } = open();
      const publicKey = value(store.make("device.main", "p256-receive"));
      const { enc, sealed } = seal(publicKey, text("info"), text("aad"), text("secret"));
      assert.deepEqual(
        value(platform.hpkeOpen("device.main", enc, text("info"), text("aad"), sealed)),
        text("secret"),
      );
    });

    test("a hybrid seal to the receiving key opens by name, its two halves made and kept as one", {
      skip,
    }, () => {
      const { store, platform, folder } = open();
      const publicKey = value(store.make("device", "receive"));
      assert.equal(publicKey.length, 1249);
      const { enc, sealed } = value(
        platform.hpkeSeal(publicKey, text("info"), text("aad"), text("secret")),
      );
      assert.equal(enc.length, 1153);
      assert.deepEqual(
        value(platform.hpkeOpen("device", enc, text("info"), text("aad"), sealed)),
        text("secret"),
      );
      refused(platform.hpkeOpen("device", enc, text("other"), text("aad"), sealed), "open-failed");
      assert.deepEqual(readdirSync(folder), ["device.receive"]);
      assert.deepEqual(value(store.publicKey("device")), publicKey);
    });

    test("a wrong info and an enc off the curve are open-failed", { skip }, () => {
      const { store, platform } = open();
      const publicKey = value(store.make("device", "p256-receive"));
      const { enc, sealed } = seal(publicKey, text("info"), new Uint8Array(0), text("x"));
      refused(
        platform.hpkeOpen("device", enc, text("other"), new Uint8Array(0), sealed),
        "open-failed",
      );
      refused(
        platform.hpkeOpen("device", offCurve, new Uint8Array(0), new Uint8Array(0), sealed),
        "open-failed",
      );
    });

    test("a store made again over the same folder uses the same keys", { skip }, () => {
      const first = open();
      const signing = value(first.store.make("a", "sign"));
      const receiving = value(first.store.make("b", "receive"));
      first.store.close(); // the app quit: the lock goes with the store
      const second = open(first.folder);
      assert.deepEqual(value(second.store.publicKey("a")), signing);
      assert.equal(verifies(signing, text("m"), value(second.store.sign("a", text("m")))), true);
      const { enc, sealed } = value(
        second.platform.hpkeSeal(receiving, new Uint8Array(0), new Uint8Array(0), text("x")),
      );
      assert.deepEqual(
        value(second.platform.hpkeOpen("b", enc, new Uint8Array(0), new Uint8Array(0), sealed)),
        text("x"),
      );
    });

    test("a key of one use never serves the other", { skip }, () => {
      const { store, platform } = open();
      const receiving = value(store.make("r", "receive"));
      value(store.make("s", "sign"));
      refused(store.sign("r", text("m")), "no-such-key");
      const { enc, sealed } = value(
        platform.hpkeSeal(receiving, new Uint8Array(0), new Uint8Array(0), text("x")),
      );
      refused(
        platform.hpkeOpen("s", enc, new Uint8Array(0), new Uint8Array(0), sealed),
        "no-such-key",
      );
      assert.ok(store.has("r") && store.has("s"));
      assert.ok(store.has("r", "receive") && !store.has("r", "sign"));
      refused(store.make("r", "sign"), "key-exists");
    });

    test("a damaged blob is a fault, not a value, and its message holds no dump of an error", {
      skip,
    }, () => {
      const { store, folder, platform } = open();
      const receiving = value(store.make("r", "receive"));
      value(store.make("s", "sign"));
      for (const file of ["s.sign", "r.receive"]) {
        const path = join(folder, file);
        const blob = readFileSync(path);
        // The enclave rejects a blob with a changed byte; the fake, which holds a key in the clear, a cut one.
        if (engine.real) {
          blob[blob.length - 1] = (blob[blob.length - 1] as number) ^ 0xff;
          blob[blob.length >> 1] = (blob[blob.length >> 1] as number) ^ 0xff;
          writeFileSync(path, blob);
        } else {
          writeFileSync(path, blob.subarray(0, 5));
        }
      }
      const { enc, sealed } = value(
        platform.hpkeSeal(receiving, new Uint8Array(0), new Uint8Array(0), text("x")),
      );
      for (const call of [
        () => store.sign("s", text("m")),
        () => platform.hpkeOpen("r", enc, new Uint8Array(0), new Uint8Array(0), sealed),
      ]) {
        assert.throws(call, (error: Error) => {
          assert.ok(error instanceof KeyStoreFault, String(error));
          for (const dump of ["Error Domain=", "UserInfo=", "Error("])
            assert.ok(!error.message.includes(dump));
          assert.ok(!error.message.includes(folder), "no path");
          return true;
        });
      }
    });

    test("a delete removes the key, a second one is no-such-key", { skip }, () => {
      const { store, folder } = open();
      value(store.make("k", "sign"));
      value(store.delete("k"));
      refused(store.publicKey("k"), "no-such-key");
      refused(store.delete("k"), "no-such-key");
      assert.equal(store.has("k"), false);
      assert.deepEqual(readdirSync(folder), []);
    });

    test("a read-only folder makes delete io-failed and keeps the key", { skip }, () => {
      const { store, folder } = open();
      const publicKey = value(store.make("k", "sign"));
      chmodSync(folder, 0o500);
      refused(store.delete("k"), "io-failed");
      chmodSync(folder, 0o700);
      assert.deepEqual(value(store.publicKey("k")), publicKey);
    });

    test("a delete whose folder sync fails is io-failed, not ok: the removal was not recorded", {
      skip,
    }, () => {
      const { store, folder } = open();
      value(store.make("k", "sign"));
      const real = fs.fsyncSync;
      const failing = mock.method(fs, "fsyncSync", () => {
        throw Object.assign(new Error("EIO"), { code: "EIO" });
      });
      syncBuiltinESMExports();
      try {
        refused(store.delete("k"), "io-failed");
        assert.equal(failing.mock.callCount(), 1, "the sync was the call that failed");
      } finally {
        failing.mock.restore();
        syncBuiltinESMExports();
      }
      assert.equal(fs.fsyncSync, real);
      assert.deepEqual(readdirSync(folder), [], "the file is gone: only its record may be missing");
    });

    test("a blob that cannot be read is a KeyStoreFault, not a raw error", { skip }, () => {
      const { store, folder } = open();
      mkdirSync(join(folder, "d.sign")); // opens, then read() is EISDIR
      assert.throws(
        () => store.sign("d", text("m")),
        (error: Error) => {
          assert.ok(error instanceof KeyStoreFault, `${error.constructor.name}: ${error.message}`);
          assert.ok(!error.message.includes(folder), "no path");
          return true;
        },
      );
      assert.throws(() => store.publicKey("d"), KeyStoreFault);
    });

    test("a closed store answers nothing: every call is refused before it touches the folder", {
      skip,
    }, () => {
      const folder = scratch();
      const first = open(folder).store;
      value(first.make("k", "sign"));
      first.close();
      const second = open(folder).store; // holds the lock now
      for (const call of [
        () => first.make("m", "sign"),
        () => first.delete("k"),
        () => first.sign("k", text("m")),
        () => first.publicKey("k"),
        () => first.agree("k", offCurve),
      ]) {
        assert.throws(call, StoreError);
      }
      assert.deepEqual(readdirSync(folder), ["k.sign"], "nothing was written or removed");
      assert.equal(second.has("k"), true);
      first.close(); // a second close does nothing
    });

    test("a leftover temporary file is removed at open and never blocks a make", { skip }, () => {
      const folder = scratch();
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const leftover = join(folder, ".tmp-deadbeef");
      writeFileSync(leftover, "x");
      const { store } = open(folder);
      assert.deepEqual(readdirSync(folder), []);
      value(store.make("k", "sign"));
      assert.deepEqual(readdirSync(folder), ["k.sign"]);
    });

    test("two folders never see each other's names", { skip }, () => {
      const first = open().store;
      const second = open().store;
      value(first.make("device", "sign"));
      assert.equal(first.has("device"), true);
      assert.equal(second.has("device"), false);
      refused(second.publicKey("device"), "no-such-key");
      value(second.make("device", "sign"));
    });

    test("bad names are bad-input for a make and no key for the rest, before the disk", {
      skip,
    }, () => {
      const { store, folder, platform } = open();
      for (const name of [
        "",
        "A",
        "a/b",
        "../a",
        ".a",
        "a.",
        "a..b",
        "a b",
        "é",
        "a".repeat(65),
        ".tmp-x",
        "a\nb",
        "a\0b",
      ]) {
        // Only a make is refused for its name; a name the store cannot hold holds no key (`KeyStore`'s contract).
        refused(store.make(name, "sign"), "bad-input", name);
        refused(store.delete(name), "no-such-key", name);
        refused(store.publicKey(name), "no-such-key", name);
        refused(store.sign(name, text("m")), "no-such-key", name);
        refused(store.agree(name, offCurve), "no-such-key", name);
        value(platform.deleteKey(name)); // a delete of nothing is ok, whatever the name
        refused(platform.publicKey(name), "no-such-key", name);
        assert.equal(store.has(name), false, name);
      }
      assert.deepEqual(readdirSync(folder), []);
      value(store.make("a-b.c-d.e", "sign"));
    });

    test("a name whose file name would be too long is bad-input, one that fits is made", {
      skip,
    }, () => {
      const { store } = open();
      const long = Array<string>(4).fill("a".repeat(64)).join("."); // 259 bytes
      refused(store.make(long, "sign"), "bad-input");
      const fits = `${"a".repeat(64)}.${"b".repeat(64)}.${"c".repeat(60)}`; // 190
      value(store.make(fits, "sign"));
      const limit = `${"a".repeat(64)}.${"b".repeat(64)}.${"c".repeat(64)}.${"d".repeat(5)}`; // 200
      assert.equal(limit.length, 200);
      value(store.make(limit, "sign"));
      refused(store.make(`${limit}d`, "sign"), "bad-input"); // 201
    });

    test("files are 0600 and the folder 0700", { skip }, () => {
      const { store, folder } = open();
      value(store.make("k", "receive"));
      assert.equal(statSync(folder).mode & 0o777, 0o700);
      assert.equal(statSync(join(folder, "k.receive")).mode & 0o777, 0o600);
    });

    test("a symbolic link, other permissions, another store's lock and a failed exclusion refuse the store", {
      skip,
    }, () => {
      const real = scratch();
      mkdirSync(real, { recursive: true, mode: 0o700 });
      const link = scratch();
      mkdirSync(join(link, ".."), { recursive: true });
      symlinkSync(real, link);
      assert.throws(() => new SecureEnclaveKeyStore(testHost(addon as Addon), link), StoreError);
      const wide = scratch();
      mkdirSync(wide, { recursive: true });
      chmodSync(wide, 0o755);
      assert.throws(() => new SecureEnclaveKeyStore(testHost(addon as Addon), wide), StoreError);
      const held = open(real);
      assert.throws(() => new SecureEnclaveKeyStore(testHost(addon as Addon), real), StoreBusy);
      assert.ok(held.store);
    });

    test("a second store is refused and the first keeps working; a temporary file in flight stays", {
      skip,
    }, () => {
      const first = open();
      const inFlight = join(first.folder, ".tmp-inflight");
      writeFileSync(inFlight, "x"); // another store's write in flight
      assert.throws(
        () => new SecureEnclaveKeyStore(testHost(addon as Addon), first.folder),
        StoreBusy,
      );
      assert.equal(
        readdirSync(first.folder).includes(".tmp-inflight"),
        true,
        "a refused store removed a temporary file",
      );
      value(first.store.make("k", "sign"));
    });

    test("a short sealed text is open-failed", { skip }, () => {
      const { store, platform } = open();
      const publicKey = value(store.make("device", "p256-receive"));
      const { enc } = seal(publicKey, new Uint8Array(0), new Uint8Array(0), text("x"));
      for (const count of [0, 15]) {
        refused(
          platform.hpkeOpen(
            "device",
            enc,
            new Uint8Array(0),
            new Uint8Array(0),
            new Uint8Array(count),
          ),
          "open-failed",
          `${count} bytes`,
        );
      }
    });

    test("the enc is answered before a blob is read: a bad shape is bad-input, a point off the curve open-failed", {
      skip,
    }, () => {
      const { store, platform, folder } = open();
      value(store.make("r", "p256-receive"));
      // A blob nothing can read: the answers below come from the enc alone, before it is read.
      writeFileSync(join(folder, "r.p256-receive"), "not a blob");
      const none = new Uint8Array(0);
      for (const [enc, answer] of [
        [new Uint8Array(64), "bad-input"],
        [Uint8Array.from([2, ...new Uint8Array(64)]), "bad-input"],
        [offCurve, "open-failed"],
      ] as const) {
        refused(platform.hpkeOpen("r", enc, none, none, new Uint8Array(32)), answer);
      }
    });

    test("a missing receiving key is no-such-key whatever the enc", { skip }, () => {
      const { store, platform } = open();
      value(store.make("s", "sign"));
      const none = new Uint8Array(0);
      for (const name of ["missing", "s"]) {
        for (const enc of [new Uint8Array(64), offCurve]) {
          refused(
            platform.hpkeOpen(name, enc, none, none, new Uint8Array(32)),
            "no-such-key",
            name,
          );
        }
      }
    });

    test("a write never replaces: a file that appears after the check stays, and no temporary is left", {
      skip,
    }, () => {
      const folder = scratch();
      const racing: Addon = {
        ...over(addon as Addon),
        makeMldsa() {
          writeFileSync(join(folder, "k.sign"), "first"); // appears after `has` said no
          return (addon as Addon).makeMldsa();
        },
      };
      const { store } = open(folder, racing);
      refused(store.make("k", "sign"), "key-exists");
      assert.equal(readFileSync(join(folder, "k.sign"), "utf8"), "first");
      assert.deepEqual(readdirSync(folder), ["k.sign"]);
    });

    test("a blob that is empty, or is a link, is a fault", { skip }, () => {
      const { store, folder } = open();
      writeFileSync(join(folder, "e.sign"), "");
      assert.throws(() => store.sign("e", text("m")), KeyStoreFault);
      writeFileSync(join(folder, "target"), "x");
      symlinkSync(join(folder, "target"), join(folder, "l.sign"));
      assert.throws(() => store.sign("l", text("m")), KeyStoreFault);
    });

    test("the folder is excluded from backup before the first blob is written", { skip }, () => {
      const folder = scratch();
      const calls: string[] = [];
      const watching: Addon = {
        ...over(addon as Addon),
        excludeFromBackup(path) {
          calls.push(`${path.toString() === folder}:${readdirSync(folder).length}`);
          (addon as Addon).excludeFromBackup(path);
        },
      };
      const { store } = open(folder, watching);
      value(store.make("k", "sign"));
      assert.deepEqual(calls, ["true:0"], "once, on the folder, while it held no file");
      if (engine.real) {
        const marks = execFileSync("/usr/bin/xattr", [folder]).toString();
        assert.match(marks, /com\.apple\.metadata:com_apple_backup_excludeItem/);
      }
    });

    test("a failed exclusion refuses the setup and writes no file", { skip }, () => {
      const folder = scratch();
      const failing: Addon = {
        ...over(addon as Addon),
        excludeFromBackup() {
          throw new Error("not excluded");
        },
      };
      assert.throws(() => new SecureEnclaveKeyStore(testHost(failing), folder), StoreError);
      assert.deepEqual(readdirSync(folder), []);
      open(folder); // the lock was released
    });

    test("through the platform by name", { skip }, () => {
      const { platform } = open();
      const publicKey = value(platform.makeKeyPair("device", "sign"));
      assert.equal(
        platform.verify(publicKey, text("m"), value(platform.sign("device", text("m")))),
        true,
      );
      refused(platform.makeKeyPair("device", "receive"), "key-exists");
      value(platform.deleteKey("device"));
      refused(platform.publicKey("device"), "no-such-key");
      value(platform.deleteKey("device")); // nothing holds the name: ok
    });

    test("a fault of the addon is a KeyStoreFault with the addon's own sentence, any other error one with none of its text", {
      skip,
    }, () => {
      const { store, folder } = open(scratch(), {
        ...over(addon as Addon),
        mldsaSign() {
          throw new TypeError("a secret detail");
        },
      });
      value(store.make("k", "sign"));
      assert.throws(
        () => store.sign("k", text("m")),
        (error: Error) =>
          error instanceof KeyStoreFault && !error.message.includes("secret detail"),
      );
      const failing = open(scratch(), {
        ...over(addon as Addon),
        mldsaPublic() {
          throw Object.assign(new Error("the Secure Enclave key store failed (domain code 1)"), {
            code: "fault",
          });
        },
      });
      assert.throws(
        () => failing.store.make("k", "sign"),
        (error: Error) =>
          error instanceof KeyStoreFault &&
          error.message === "the Secure Enclave key store failed (domain code 1)",
      );
      assert.deepEqual(
        readdirSync(failing.folder),
        [],
        "a key whose public half cannot be read is never kept",
      );
      assert.ok(folder);
    });
  });
}
