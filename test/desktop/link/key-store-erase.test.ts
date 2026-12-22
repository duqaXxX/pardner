/**
 * The shared secret of an open through the key store is erased everywhere it was held: the copy the
 * store hands on (`openWith` erases it) and the addon's own buffer, which would otherwise keep it until
 * it is collected (crypto.md 8).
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

const { seal } = createHpke(nodePrimitives);

test("the agreement the addon returned is erased after an open through the store", () => {
  const base = fakeAddon();
  const returned: Buffer[] = [];
  const addon = {
    ...base,
    agree: (blob: Buffer, peer: Uint8Array) => {
      const out = base.agree(blob, peer);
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
    const { enc, sealed } = seal(made.value, none, none, Buffer.from("x"));
    assert.ok(platform.hpkeOpen("r", enc, none, none, sealed).ok);
    assert.equal(returned.length, 1);
    assert.ok(
      returned[0]?.every((b) => b === 0),
      "the addon's agreement is still in memory",
    );
  } finally {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
