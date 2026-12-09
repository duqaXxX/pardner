/**
 * The card's controller, registry and hooks carry a one-line contract on each exported function (the project's convention for what a
 * module offers), read off the sources as text. A component (a name that starts with a capital) is drawn by its file's own comment.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const VIEW = join(import.meta.dirname, "..", "..", "..", "desktop", "pages", "composer", "view");
const EXPORTED = /^export (?:async )?function [a-z]\w*|^export const [a-z]\w* =/;

/** The exported functions of `text` that no comment ends right above: `name` and the line. */
function bare(text: string): string[] {
  const lines = text.split("\n");
  return lines.flatMap((line, at) => {
    if (!EXPORTED.test(line)) return [];
    // A `const` is a function only when it is an arrow function: a value needs no contract line.
    if (line.startsWith("export const") && !/=\s*(?:async\s*)?(?:\(|\w+\s*=>|<)/.test(line))
      return [];
    return /\*\/\s*$/.test(lines[at - 1] ?? "") ? [] : [line];
  });
}

test("a source's exported function with no comment above it is found", () => {
  assert.deepEqual(bare("export function a() {}"), ["export function a() {}"]);
  assert.deepEqual(bare("/** Does it. */\nexport function a() {}"), []);
  assert.deepEqual(bare("export const b = 3;"), []);
  assert.deepEqual(bare("export const b = (x: number) => x;"), [
    "export const b = (x: number) => x;",
  ]);
  assert.deepEqual(bare("export const useIt = (c: C) =>\n  go(c);"), [
    "export const useIt = (c: C) =>",
  ]);
});

test("every exported function of the composer's view folder says in a line what it does", () => {
  const found = readdirSync(VIEW)
    .filter((name) => /\.tsx?$/.test(name))
    .flatMap((name) =>
      bare(readFileSync(join(VIEW, name), "utf8")).map((line) => `${name}: ${line}`),
    );
  assert.deepEqual(found, []);
});
