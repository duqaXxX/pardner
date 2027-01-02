/**
 * The link's side of the addon (`desktop/link-node/`): the ML calls of `LinkHost.enclave` and the
 * SHA3-256 of `LinkHost.crypto`, over the stand-in (`test/support/fake-enclave.ts`), so that they run
 * on every machine. The real addon's answers are `enclave-addon.test.ts`.
 */
import assert from "node:assert/strict";
import { createPublicKey, encapsulate, verify } from "node:crypto";
import { test } from "node:test";
import type { Enclaved } from "../../../app/link/host.ts";
import type { Addon } from "../../../desktop/link-node/enclave.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { testHost } from "../../support/link-host.ts";

function bytesOf(outcome: Enclaved): Uint8Array {
  assert.equal(outcome.is, "ok");
  return (outcome as { bytes: Uint8Array }).bytes;
}

test("the enclave signs with ML-DSA and opens with ML-KEM through the addon", () => {
  const { enclave } = testHost();
  const dsa = bytesOf(enclave.makeMldsa());
  const message = new TextEncoder().encode("message");
  const dsaPublic = createPublicKey({
    key: Buffer.from(bytesOf(enclave.mldsaPublic(dsa))),
    format: "raw-public",
    asymmetricKeyType: "ml-dsa-65",
  });
  assert.ok(verify(null, message, dsaPublic, bytesOf(enclave.mldsaSign(dsa, message))));

  const kem = bytesOf(enclave.makeMlkem());
  const { sharedKey, ciphertext } = encapsulate(
    createPublicKey({
      key: Buffer.from(bytesOf(enclave.mlkemPublic(kem))),
      format: "raw-public",
      asymmetricKeyType: "ml-kem-768",
    }),
  );
  assert.deepEqual(
    Buffer.from(bytesOf(enclave.mlkemDecapsulate(kem, new Uint8Array(ciphertext)))),
    sharedKey,
  );
});

test("a failure of an ML call is a fault, and the addon's buffer of a secret is erased", () => {
  const { enclave } = testHost();
  const notAKey = new Uint8Array(1);
  for (const outcome of [
    enclave.mldsaPublic(notAKey),
    enclave.mlkemPublic(notAKey),
    enclave.mldsaSign(notAKey, notAKey),
    enclave.mlkemDecapsulate(notAKey, new Uint8Array(1088)),
  ]) {
    assert.equal(outcome.is, "fault");
  }

  const fake = fakeAddon();
  const given: Buffer[] = [];
  const keeping: Addon = {
    ...fake,
    mlkemDecapsulate: (blob, ciphertext) => {
      const secret = fake.mlkemDecapsulate(blob, ciphertext);
      given.push(secret);
      return secret;
    },
  };
  const own = testHost(keeping).enclave;
  const kem = bytesOf(own.makeMlkem());
  const opened = bytesOf(own.mlkemDecapsulate(kem, new Uint8Array(1088)));
  assert.equal(opened.length, 32);
  assert.ok(
    opened.some((byte) => byte !== 0),
    "the copy is the secret",
  );
  assert.deepEqual([...(given[0] as Buffer)], new Array(32).fill(0));
});

test("the link's SHA3-256 is the addon's, its other primitives Node's", () => {
  const fake = fakeAddon();
  const given: Buffer[] = [];
  const keeping: Addon = {
    ...fake,
    sha3_256: (data) => {
      const digest = fake.sha3_256(data);
      given.push(digest);
      return digest;
    },
  };
  const { crypto } = testHost(keeping);
  const digest = crypto.sha3_256(new TextEncoder().encode("abc"));
  assert.equal(
    Buffer.from(digest).toString("hex"),
    "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532",
  );
  assert.equal(Object.getPrototypeOf(digest), Uint8Array.prototype);
  // The digest is key material of a seal: the addon's buffer is erased.
  assert.deepEqual([...(given[0] as Buffer)], new Array(32).fill(0));
  assert.equal(crypto.sha256(new Uint8Array(0)).length, 32);
});
