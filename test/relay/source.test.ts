import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { blank } from "../support/source-scan.ts";

const RELAY = join(import.meta.dirname, "..", "..", "src", "relay");

/** The earlier product's name, built from parts so that the repository never spells it. */
const OLD_NAME = ["alla", "board"].join("");
const NAMES = new RegExp(`${OLD_NAME}|pardner`, "i");

/** Whether a string or an identifier of `source` holds the product's name, old or new. */
export function naming(source: string): boolean {
  return NAMES.test(blank(source, { keepText: true }));
}

test("the scan finds a name in a string or an identifier and skips a comment", () => {
  assert.equal(naming('const m = "Pardner";'), true);
  assert.equal(naming(`const ${OLD_NAME}Key = 1;`), true);
  assert.equal(naming("// pardner in a comment"), false);
});

// The one word the relay writes for the owner to read: the fixed title of a push (push design 7).
const PUSH_TITLE = 'title: "Pardner"';

test("the relay's sources hold no product name but the fixed title of a push", () => {
  const files = readdirSync(RELAY).filter((name) => name.endsWith(".ts"));
  assert.ok(files.length > 0);
  const named = files.filter((name) => {
    const source = readFileSync(join(RELAY, name), "utf8");
    return naming(name === "apns.ts" ? source.replace(PUSH_TITLE, "") : source);
  });
  assert.deepEqual(named, []);
  assert.equal(files.filter((name) => NAMES.test(name)).length, 0);
});

test("the limits take their draw from node:crypto, never Math.random", () => {
  const code = blank(readFileSync(join(RELAY, "limits.ts"), "utf8"));
  assert.doesNotMatch(code, /\bMath\s*\.\s*random\b/);
});
