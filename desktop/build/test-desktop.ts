/**
 * `npm run test:desktop`: the tests of `test/desktop/`, and the ones that drive a real Electron
 * window (every `*.window.ts` file under `test/desktop/`, which `npm test` does not run). The app's pages,
 * preload and addons are built first, and a missing Electron binary ends the run with one line.
 *
 * Run it under a time limit: `timeout -k 10 1200 npm run test:desktop`.
 *
 * `--windows-only` leaves out the files that are not window files, for CI, where `npm test` has run them in its own
 * jobs: they were 71% of the tests and 12% of the time, run twice (2026-12-11).
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { reporterArgs } from "../../.github/scripts/slowest-files.mjs";
import { electronBinaryOrExit } from "./electron-binary.ts";
import { desktopTestArgs } from "./test-desktop-args.ts";

electronBinaryOrExit();

const root = join(import.meta.dirname, "..", "..");
const built = spawnSync("npm", ["run", "build:desktop"], { cwd: root, stdio: "inherit" });
if (built.status !== 0) process.exit(built.status ?? 1);

const args = [...reporterArgs(process.env), ...desktopTestArgs(process.argv.slice(2))];
const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
process.exit(result.status ?? 1);
