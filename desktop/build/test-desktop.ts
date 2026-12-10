/**
 * `npm run test:desktop`: the tests of `test/desktop/`, and the ones that drive a real Electron
 * window (every `*.window.ts` file under `test/desktop/`, which `npm test` does not run). The app's pages,
 * preload and key store addon are built first, and a missing Electron binary ends the run with one line.
 *
 * Run it under a time limit: `timeout -k 10 1200 npm run test:desktop`.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { electronBinaryOrExit } from "./electron-binary.ts";

electronBinaryOrExit();

const root = join(import.meta.dirname, "..", "..");
const built = spawnSync("npm", ["run", "build:desktop"], { cwd: root, stdio: "inherit" });
if (built.status !== 0) process.exit(built.status ?? 1);

const result = spawnSync(
  process.execPath,
  [
    "--test",
    "--test-timeout=900000",
    ...process.argv.slice(2),
    "test/desktop/**/*.test.ts",
    "test/desktop/**/*.window.ts",
  ],
  { cwd: root, stdio: "inherit" },
);
process.exit(result.status ?? 1);
