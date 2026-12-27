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
// With `PARDNER_TEST_SKIP_DIRS` set (directories directly under `test/`, comma-separated; see
// test-files.mjs) the run leaves those directories out. With `PARDNER_TEST_PART` set to `macos` or
// `linux` it takes one of the two parts CI runs apart. With `GITHUB_STEP_SUMMARY` set, as in a step
// of CI, the run also lists its slowest files there (slowest-files.mjs).
//
//   node .github/scripts/run-tests.mjs [more node --test arguments...]
import { spawn } from "node:child_process";
import { chownSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { reporterArgs } from "./slowest-files.mjs";
import { PART_VARIABLE, SKIP_VARIABLE, testPatterns } from "./test-files.mjs";

const PREFIX = "pardner-";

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
  } catch (error) {
    console.error(`could not check the temp folder: ${error.message}`);
    exitCode = 1;
  }
  // Whatever the checks above did, the folder is removed and the run ends.
  finish(exitCode);
});
