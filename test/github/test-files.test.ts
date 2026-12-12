/**
 * The file list of the suite's runner (`.github/scripts/test-files.mjs`): the one glob when no
 * directory is skipped, else the files of `test/` and of every directory under it but the ones
 * named. A name that is no directory of `test/` ends the run, so that a typo skips nothing in silence.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDirSync } from "../support/temp.ts";

const { SKIP_VARIABLE, testPatterns } = (await import(
  new URL("../../.github/scripts/test-files.mjs", import.meta.url).href
)) as {
  SKIP_VARIABLE: string;
  testPatterns: (skipDirs: string | undefined, testDir: string) => string[];
};

const REAL = join(import.meta.dirname, "..");
const WHOLE = ["test/**/*.test.ts"];

/** A `test/` folder with the directories named, and a file of its own. */
function scratch(...dirs: string[]): string {
  const root = tempDirSync("pardner-test-files-");
  for (const dir of dirs) mkdirSync(join(root, dir));
  return root;
}

test("the variable is PARDNER_TEST_SKIP_DIRS", () => {
  assert.equal(SKIP_VARIABLE, "PARDNER_TEST_SKIP_DIRS");
});

test("unset or empty, the list is the one glob", () => {
  const root = scratch("a", "b");
  assert.deepEqual(testPatterns(undefined, root), WHOLE);
  assert.deepEqual(testPatterns("", root), WHOLE);
});

test("one directory left out, the rest of test/ is listed, sorted", () => {
  const root = scratch("zeta", "a", "desktop", "m");
  assert.deepEqual(testPatterns("desktop", root), [
    "test/*.test.ts",
    "test/a/**/*.test.ts",
    "test/m/**/*.test.ts",
    "test/zeta/**/*.test.ts",
  ]);
});

test("two directories left out, in any order and with spaces around the names", () => {
  const root = scratch("a", "b", "c");
  const expected = ["test/*.test.ts", "test/b/**/*.test.ts"];
  assert.deepEqual(testPatterns("a,c", root), expected);
  assert.deepEqual(testPatterns("c, a", root), expected);
});

test("every directory left out leaves the files of test/ itself", () => {
  assert.deepEqual(testPatterns("a", scratch("a")), ["test/*.test.ts"]);
});

test("a name that is not a directory of test/ is an error that names it", () => {
  const root = scratch("a", "b");
  assert.throws(() => testPatterns("dekstop", root), /dekstop/);
  // One good name does not excuse a bad one.
  assert.throws(() => testPatterns("a,dekstop", root), /dekstop/);
  // A file of test/ is no directory either.
  assert.throws(() => testPatterns("docs.test.ts", join(REAL)), /docs\.test\.ts/);
});

test("a name with a slash or `..` is refused", () => {
  const root = scratch("a", "b");
  mkdirSync(join(root, "a", "inner"));
  for (const name of ["a/inner", "a/", "/a", "..", "../a", ".", "a\\b"]) {
    assert.throws(
      () => testPatterns(name, root),
      (error: Error) => error.message.includes(JSON.stringify(name)),
      name,
    );
  }
});

test("a comma and nothing else leaves out nothing and lists every directory", () => {
  assert.deepEqual(testPatterns(",", scratch("a")), ["test/*.test.ts", "test/a/**/*.test.ts"]);
});

test("in the real test/, desktop is the one directory left out and every other is listed", () => {
  const directories = readdirSync(REAL, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.ok(directories.includes("desktop"));
  assert.ok(directories.length > 5, directories.join(", "));
  const listed = testPatterns("desktop", REAL);
  assert.deepEqual(listed, [
    "test/*.test.ts",
    ...directories.filter((name) => name !== "desktop").map((name) => `test/${name}/**/*.test.ts`),
  ]);
  assert.ok(!listed.some((pattern) => pattern.includes("desktop")));
  assert.ok(listed.includes("test/github/**/*.test.ts"), "this file's own directory is run");
});
