/**
 * The post-quantum vectors over the link host's own primitives: Electron's Node for ML-KEM and P-256,
 * the addon for SHA3-256. It is the link's own composition, which
 * `test/protocol/post-quantum.test.ts` does not build.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { nodeServices } from "../../../desktop/link-node/host.ts";
import { createPlatform } from "../../../src/platform-js/platform.ts";
import { runVectors, type VectorFile } from "../../../src/protocol/vectors.ts";
import { builtAddon, NOT_MACOS } from "../../support/enclave-addon.ts";
import { failedHybrid } from "../../support/hybrid-vectors.ts";

for (const name of ["post-quantum", "hybrid"]) {
  test(`the vectors of ${name}.json pass on the app's primitives`, {
    skip: builtAddon() === undefined && NOT_MACOS,
  }, () => {
    const addon = builtAddon();
    assert.ok(addon, "the addon is not built");
    const file = JSON.parse(
      readFileSync(
        join(import.meta.dirname, "..", "..", "protocol", "vectors", `${name}.json`),
        "utf8",
      ),
    ) as VectorFile;
    const primitives = nodeServices(() => addon).crypto;
    if (name === "hybrid") return assert.deepEqual(failedHybrid(primitives, file), []);
    const platform = createPlatform(primitives);
    const secretPlatform = (secret: Uint8Array) =>
      createPlatform(primitives, undefined, undefined, { show: () => true, enter: () => secret });
    assert.deepEqual(runVectors(platform, file, platform.importKey, secretPlatform), []);
  });
}
