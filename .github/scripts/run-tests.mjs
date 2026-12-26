// Runs the suite in a temp folder of its own and fails when it leaves a `pardner-*` entry there.
// A test that creates a folder removes it (test/support/temp.ts); this is what notices one that
// does not, since a leak is invisible in a single run and adds up to thousands of folders.
// The folder is made for this run and handed to the tests as TMPDIR, TMP and TEMP, so what another
// process puts in the machine's shared temp folder (a second suite from another worktree, a tool)
// is not counted as ours. The run removes it at the end, whatever the outcome.
// Its path stays short: some tests put a Unix socket under it (the CLI's identity lock, in a
// scenario's home), and a socket path holds 103 usable bytes on macOS, 107 on Linux
// (src/core/lock.ts). On macOS and Linux it is `/tmp/pt-XXXXXX`, since macOS's own temp folder is
// far longer; Windows has named pipes, not socket paths, and uses `os.tmpdir()`.
//
// A run that passes whole (no arguments, not in CI, no test flag in NODE_OPTIONS) on a clean git
// tree also records the tree in the checkout's git dir, so the pre-push hook can skip a suite that
// already passed on that tree. The record is `<tree> <node version> <sha256 of
// node_modules/.package-lock.json, or "none">`: the hook (git-hooks/pre-push, private) builds the
// same line. A whole run that fails deletes it.
//
// With `PARDNER_TEST_SKIP_DIRS` set (directories directly under `test/`, comma-separated; see
// test-files.mjs) the run leaves those directories out, is not a whole run and records no pass.
// The same with `PARDNER_TEST_PART` set to `macos` or `linux`, which takes one of the two parts CI
// runs apart. With `GITHUB_STEP_SUMMARY` set, as in a step of CI, the run also lists its slowest files
// there (slowest-files.mjs).
//
//   node .github/scripts/run-tests.mjs [more node --test arguments...]
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chownSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { reporterArgs } from "./slowest-files.mjs";
import { PART_VARIABLE, SKIP_VARIABLE, testPatterns } from "./test-files.mjs";

const PREFIX = "pardner-";
/** The file in the git dir that holds the tree a whole run passed on. */
const MARKER = "pardner-suite-passed";

// Before the temp folder is made: a selection that is refused ends the run with nothing to clean.
let patterns;
try {
  patterns = testPatterns(process.env[SKIP_VARIABLE], "test", process.env[PART_VARIABLE]);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const base = process.platform === "win32" ? join(tmpdir(), "pt-") : "/tmp/pt-";
let folder;
try {
  folder = mkdtempSync(base);
  // A new folder takes its parent's group, and `/tmp`'s on macOS is `wheel`: the user is not a
  // member, so a `chmod` in the run folder silently drops setgid (a user may set a group it
  // belongs to, so this keeps it).
  if (process.platform !== "win32") chownSync(folder, process.getuid(), process.getgid());
} catch (error) {
  console.error(`could not make its temp folder in ${dirname(base)}: ${error.message}`);
  process.exit(1);
}

/** The suite's entries in its temp folder: every test folder is named after the project. */
function entries() {
  try {
    return readdirSync(folder).filter((name) => name.startsWith(PREFIX));
  } catch (error) {
    // A test removed the folder: nothing is left in it.
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

/** Output of a git command run here, or null when it fails (not a checkout, no git, no commit). */
function git(...args) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * What a recorded pass is keyed on, when the tree is clean, else null: the tree of HEAD, the Node
 * that runs the suite and the installed packages (a worktree's node_modules is a link to the main
 * checkout's, so `npm ci` there changes what runs without changing the tree).
 */
function cleanKey() {
  // The options override `status.showUntrackedFiles` and `diff.ignoreSubmodules`.
  const status = git("status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none");
  if (status !== "") return null;
  const tree = git("rev-parse", "HEAD^{tree}");
  if (tree === null) return null;
  let installed = "none";
  try {
    installed = createHash("sha256")
      .update(readFileSync(join("node_modules", ".package-lock.json")))
      .digest("hex");
  } catch {}
  return `${tree} ${process.version} ${installed}`;
}

// A whole run: the suite's own files and no other test selection (no directory or part left out either). A
// test flag in NODE_OPTIONS reaches the `node --test` started below, and NODE_TEST_CONTEXT makes it run no tests at all.
const wholeRun =
  process.argv.length === 2 &&
  !process.env.CI &&
  !process.env.NODE_TEST_CONTEXT &&
  (process.env[SKIP_VARIABLE] ?? "") === "" &&
  (process.env[PART_VARIABLE] ?? "") === "" &&
  !/--test/.test(process.env.NODE_OPTIONS ?? "");

// Taken before the suite, and checked again after it: the tree that passed is the one recorded.
const keyBefore = wholeRun ? cleanKey() : null;

/** The record's file in the git dir, or null outside a checkout. */
function markerPath() {
  const path = git("rev-parse", "--git-path", MARKER);
  return path === null ? null : resolve(path);
}

/** Records `keyBefore` as passed when the tree is still the same and clean. */
function recordPass() {
  if (keyBefore === null || cleanKey() !== keyBefore) return;
  const path = markerPath();
  if (path === null) return;
  try {
    writeFileSync(path, `${keyBefore}\n`);
  } catch (error) {
    console.error(`could not record the pass in ${path}: ${error.message}`);
  }
}

/** Deletes the record: a whole run just failed, and a pass of this tree before it proves nothing. */
function forgetPass() {
  const path = markerPath();
  if (path === null) return;
  try {
    unlinkSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") console.error(`could not delete ${path}: ${error.message}`);
  }
}

/** Removes the run's folder, then exits. A folder a tool still holds (Windows) is only reported. */
function finish(code) {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    console.error(`could not remove ${folder}: ${error.message}`);
  }
  process.exit(code);
}

// Arguments go before the suite's files: `node --test` ignores a test flag (`--test-skip-pattern`,
// `--test-name-pattern`) that comes after them.
const child = spawn(
  process.execPath,
  ["--test", "--test-timeout=300000", ...reporterArgs(process.env), ...process.argv.slice(2), ...patterns],
  {
    stdio: "inherit",
    env: { ...process.env, TMPDIR: folder, TMP: folder, TEMP: folder },
  },
);

// A stop (Ctrl-C, a timeout's SIGTERM or SIGALRM, a closed terminal's SIGHUP) reaches the tests; the
// child's end then removes the folder. Left to their defaults these signals would end this process
// with the tests running on in a folder nobody removes. `node --test` dies on SIGHUP and SIGALRM
// without stopping its per-file processes, which then make the folder again after it was removed; it
// stops them on SIGINT and SIGTERM, so those two are what it is sent.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGALRM"]) {
  const forwarded = signal === "SIGINT" ? "SIGINT" : "SIGTERM";
  process.on(signal, () => child.kill(forwarded));
}

child.on("error", (error) => {
  console.error(`could not run the tests: ${error.message}`);
  finish(1);
});

child.on("exit", (code, signal) => {
  let exitCode = code ?? 1;
  try {
    const left = signal === null ? entries() : [];
    if (left.length > 0) {
      console.error(
        `\nThe suite left ${left.length} new entries in ${folder}; remove them in the test that made them:`,
      );
      for (const name of left.slice(0, 20)) console.error(`  ${name}`);
      exitCode = 1;
    }
    if (exitCode === 0) recordPass();
    else if (wholeRun) forgetPass();
  } catch (error) {
    console.error(`could not check the temp folder: ${error.message}`);
    exitCode = 1;
  }
  // Whatever the checks above did, the folder is removed and the run ends.
  finish(exitCode);
});
