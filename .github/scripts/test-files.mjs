// The files `npm test` runs, for `run-tests.mjs`. Node has no flag that leaves a folder out (only
// `--test-name-pattern` and `--test-skip-pattern`, by test name; nodejs.org/api/test.html, v26.14.0,
// read 2026-12-12), so a run that skips a directory of `test/` names the others itself.
//
// Plain JavaScript importing Node's standard library only, like the other scripts here.
import { readdirSync } from "node:fs";

/** The variable: a comma-separated list of directories directly under `test/` that the run leaves out. */
export const SKIP_VARIABLE = "PARDNER_TEST_SKIP_DIRS";

/**
 * The glob patterns `node --test` takes. With nothing to skip, the one glob that holds every file
 * of `test/`; else `test/*.test.ts` and one glob for each directory of `testDir` not named, sorted.
 * A name that is no directory of `testDir` (a typo, a file, a path with a slash or `..`) throws, so
 * that a skip of nothing is never silent.
 */
export function testPatterns(skipDirs, testDir) {
  if ((skipDirs ?? "") === "") return ["test/**/*.test.ts"];
  const names = skipDirs
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  const directories = readdirSync(testDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const name of names) {
    if (!directories.includes(name)) {
      throw new Error(`${SKIP_VARIABLE} names ${JSON.stringify(name)}, which is not a directory of test/`);
    }
  }
  return [
    "test/*.test.ts",
    ...directories.filter((name) => !names.includes(name)).map((name) => `test/${name}/**/*.test.ts`),
  ];
}
