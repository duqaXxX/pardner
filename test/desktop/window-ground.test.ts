/**
 * The colour a window has before its page paints (`desktop/main/ground.ts`) is the page's own ground:
 * `--color-bg` of each theme in `tokens.json`. A window that shows with another colour flashes it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { GROUND } from "../../desktop/main/ground.ts";

const TOKENS = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "..", "..", "desktop", "pages", "shared", "tokens.json"),
    "utf8",
  ),
) as { colors: { bg: { light: string; dark: string } } };

test("a window's ground is the page's background in each theme", () => {
  assert.deepEqual(GROUND, TOKENS.colors.bg);
});
