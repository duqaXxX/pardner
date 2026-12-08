/**
 * The scenarios of the link's driver against a real relay run on Electron's Node too, where the
 * Swift-backed tests are skipped by name (`SWIFT_TESTS`): a title here that matched one of those
 * patterns would be skipped silently (P1 design reference, L3).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..", "..", "..");

test("no scenario of the driver has a title that Electron's run skips as a Swift test", () => {
  const runner = readFileSync(join(ROOT, "desktop", "build", "test-electron-node.ts"), "utf8");
  const list = /const SWIFT_TESTS = \[([^\]]*)\]/.exec(runner)?.[1] ?? "";
  const patterns = [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1] as string);
  assert.ok(patterns.length >= 4, "the patterns were read");
  const files = readdirSync(import.meta.dirname).filter((name) =>
    /^relay-(follow|first-device|devices)\.test\.ts$/.test(name),
  );
  assert.equal(files.length, 3);
  for (const file of files) {
    const source = readFileSync(join(import.meta.dirname, file), "utf8");
    const titles = [...source.matchAll(/^test\(\s*"([^"]+)"/gm)].map((m) => m[1] as string);
    assert.ok(titles.length > 0, `${file}: no title read`);
    for (const title of titles)
      for (const pattern of patterns)
        assert.ok(!new RegExp(pattern).test(title), `${file}: "${title}" matches "${pattern}"`);
  }
});
