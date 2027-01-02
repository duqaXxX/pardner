/**
 * The shared secrets of an open through the key store are erased everywhere they were held: the copy
 * the store hands on (`hybridOpenWith` erases it) and the addon's own buffers, which would otherwise
 * keep them until they are collected (crypto.md 8).
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SecureEnclaveKeyStore } from "../../../app/link/key-store.ts";
import { createHpke } from "../../../src/platform-js/hpke.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { nodePrimitives } from "../../../src/platform-node/primitives.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { testHost } from "../../support/link-host.ts";

const { hybridSeal } = createHpke(nodePrimitives);

test("the secrets the addon returned are erased after an open through the store", () => {
  const base = fakeAddon();
  const returned: Buffer[] = [];
  const addon = {
    ...base,
    agree: (blob: Buffer, peer: Uint8Array) => {
      const out = base.agree(blob, peer);
      returned.push(out);
      return out;
    },
    mlkemDecapsulate: (blob: Buffer, ciphertext: Uint8Array) => {
      const out = base.mlkemDecapsulate(blob, ciphertext);
      returned.push(out);
      return out;
    },
  };
  const folder = mkdtempSync(join(tmpdir(), "pardner-test-erase-"));
  const store = new SecureEnclaveKeyStore(testHost(addon), join(folder, "keys"));
  try {
    const platform = createNodePlatform(undefined, { keyStore: store });
    const made = platform.makeKeyPair("r", "receive");
    assert.ok(made.ok);
    const none = new Uint8Array(0);
    const { enc, sealed } = hybridSeal(made.value, none, none, Buffer.from("x"));
    assert.ok(platform.hpkeOpen("r", enc, none, none, sealed).ok);
    assert.equal(returned.length, 2, "the decapsulated secret and the agreement");
    assert.ok(
      returned.every((secret) => secret.every((b) => b === 0)),
      "a secret of the addon is still in memory",
    );
  } finally {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
