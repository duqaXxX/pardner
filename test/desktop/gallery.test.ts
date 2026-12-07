/**
 * The components' gallery is for the page tests and lives in `test/desktop/window/pages/`: nothing under
 * `desktop/pages/` names it, so that it never ships and never counts as production code.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

const PAGES = join(import.meta.dirname, "..", "..", "desktop", "pages");

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(?:tsx?|html)$/.test(entry.name) ? [path] : [];
  });
}

test("no page of the app names the gallery", () => {
  const importers = sources(PAGES)
    .filter((path) =>
      /gallery/i.test(readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")),
    )
    .map((path) => relative(PAGES, path));
  assert.deepEqual(importers, []);
});
