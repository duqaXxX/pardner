// The files `npm test` runs, for `run-tests.mjs`. Node has no flag that leaves a folder out (only
// `--test-name-pattern` and `--test-skip-pattern`, by test name; nodejs.org/api/test.html, v26.14.0,
// read 2026-12-12), so a run that leaves folders of `test/` out names the others itself.
//
// Plain JavaScript importing Node's standard library only, like the other scripts here.
import { readdirSync } from "node:fs";
import { join } from "node:path";

/** The variable: a comma-separated list of directories directly under `test/` that the run leaves out. */
export const SKIP_VARIABLE = "PARDNER_TEST_SKIP_DIRS";

/** The variable: `macos` or `linux`, the part of the files a job of `ci.yml` runs; unset, a run takes both. */
export const PART_VARIABLE = "PARDNER_TEST_PART";

/**
 * The folders under `test/` whose tests depend on no platform: CI's two parts are these on Linux and the
 * rest on macOS (the floor job runs `test/github` on macOS too). Both parts are made from this one list, so
 * that no file is in both or in neither.
 */
export const LINUX_FOLDERS = ["desktop/reading", "desktop/markdown", "github"];

/**
 * The patterns for the test files of `dir` but those of the folders `excluded`, each a path below it:
 * a folder that holds an excluded one is listed folder by folder, every other with one glob.
 */
function allBut(dir, excluded, prefix = "test") {
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  return [
    `${prefix}/*.test.ts`,
    ...names.flatMap((name) => {
      if (excluded.includes(name)) return [];
      const below = excluded
        .filter((path) => path.startsWith(`${name}/`))
        .map((path) => path.slice(name.length + 1));
      return below.length === 0
        ? [`${prefix}/${name}/**/*.test.ts`]
        : allBut(join(dir, name), below, `${prefix}/${name}`);
    }),
  ];
}

/**
 * The glob patterns `node --test` takes. With nothing to skip and no part, the one glob that holds
 * every file of `test/`. With a part, `linux` is the folders of `LINUX_FOLDERS` and `macos` all the
 * others. With directories to skip, `test/*.test.ts` and one glob for each directory of `testDir`
 * not named, sorted. A name that is no directory of `testDir` (a typo, a file, a path with a slash
 * or `..`) throws, so that a skip of nothing is never silent; so do an unknown part, and a part
 * beside directories to skip, which together could leave no pattern, and `node --test` given none
 * runs every file under `test/`.
 */
export function testPatterns(skipDirs, testDir, part) {
  if ((part ?? "") !== "") {
    if (part !== "macos" && part !== "linux") {
      throw new Error(`${PART_VARIABLE} is ${JSON.stringify(part)}, which is neither "macos" nor "linux"`);
    }
    if ((skipDirs ?? "") !== "") {
      throw new Error(`${PART_VARIABLE} and ${SKIP_VARIABLE} are both set, and a run takes one of them`);
    }
    if (part === "macos") return allBut(testDir, LINUX_FOLDERS);
    return LINUX_FOLDERS.map((folder) => `test/${folder}/**/*.test.ts`);
  }
  if ((skipDirs ?? "") === "") return ["test/**/*.test.ts"];
  const names = skipDirs
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  const directories = readdirSync(testDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  for (const name of names) {
    if (!directories.includes(name)) {
      throw new Error(`${SKIP_VARIABLE} names ${JSON.stringify(name)}, which is not a directory of test/`);
    }
  }
  return allBut(testDir, names);
}
