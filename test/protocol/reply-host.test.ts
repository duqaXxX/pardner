/**
 * The field `host` of a bot's reply to the code view (code host design 4.4): the vectors of reply-host.json, written apart from
 * the package by a generator of their own. The joined script runs the same file (joined.test.ts).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { runVectors } from "../../src/protocol/vectors.ts";

test("the vectors of reply-host.json pass, and a changed expectation is named", () => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", "reply-host.json"), "utf8"),
  );
  const platform = createNodePlatform();
  assert.deepEqual(runVectors(platform, file), []);
  assert.ok(file.cases.length > 0);
  const changed = structuredClone(file);
  changed.cases[0].output = "null";
  assert.deepEqual(runVectors(platform, changed), [changed.cases[0].name]);
});
