/**
 * The vectors of the post-quantum algorithms (keys design 3 and 6) on Node: `post-quantum.json`,
 * ML-DSA-65 and the derivation from one secret, and `hybrid.json`, SHA3-256, ML-KEM-768 and the
 * hybrid seal MLKEM768-P256.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { nodePrimitives } from "../../src/platform-node/primitives.ts";
import { runVectors, type VectorFile } from "../../src/protocol/vectors.ts";
import { failedHybrid } from "../support/hybrid-vectors.ts";

const vectors = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", `${name}.json`), "utf8"),
  ) as VectorFile;

/** A platform whose person types `secret`: the test-only way to give a recovery its secret. */
const secretPlatform = (secret: Uint8Array) =>
  createNodePlatform({ show: () => true, enter: () => secret });

// `post-quantum.json` runs through `Platform`; `hybrid.json`, the primitives beneath it, through its own runner.
for (const [name, failed] of [
  [
    "post-quantum",
    (file: VectorFile) => {
      const platform = createNodePlatform();
      return runVectors(platform, file, platform.importKey, secretPlatform);
    },
  ],
  ["hybrid", (file: VectorFile) => failedHybrid(nodePrimitives, file)],
] as const) {
  test(`the vectors of ${name}.json pass, and a changed expectation is named`, () => {
    const file = vectors(name);
    assert.ok(file.cases.length > 20);
    assert.deepEqual(failed(file), []);
    // every case fails when what it expects is changed: none passes by not being read
    const changed = structuredClone(file) as unknown as {
      structure: string;
      cases: { name: string; fails?: string; output?: string; valid?: boolean }[];
    };
    for (const c of changed.cases) {
      if (c.fails !== undefined) delete c.fails;
      else if (c.valid !== undefined) c.valid = !c.valid;
      else c.output = `${c.output}00`;
    }
    assert.deepEqual(
      failed(changed as unknown as VectorFile),
      file.cases.map((c) => c.name),
    );
  });
}
