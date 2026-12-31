/**
 * `npm run test:electron-node`: the protocol, the Node platform, the relay client's and the
 * app's signed manifest tests, a second time, on the Node that ships inside the app. The repository's tests run on Node 26 with
 * OpenSSL; the app's link process runs on Electron's Node 24 with BoringSSL, so what the app runs is
 * tried here. The development binary runs as plain Node (`ELECTRON_RUN_AS_NODE`), one process per file,
 * which inherits it, as it does the preload that gives it SHA3-256. A test that cannot
 * pass there for a cause in the test is marked where it is written (`test/support/electron-node.ts`).
 *
 * Run it under a time limit: `timeout -k 10 600 npm run test:electron-node`.
 */
import { spawn } from "node:child_process";
import { chownSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { reporterArgs } from "../../.github/scripts/slowest-files.mjs";
import { BUILT_ADDON, buildAddon } from "../../test/support/enclave-addon.ts";
import { electronBinaryOrExit } from "./electron-binary.ts";

const FOLDERS = [
  "test/protocol",
  "test/platform-node",
  "test/chat/relay",
  "test/relay-link",
  "test/desktop/link",
  "test/desktop/update",
];

const binary = electronBinaryOrExit();
const root = join(import.meta.dirname, "..", "..");

// Electron's Node has no SHA3-256: each test process takes the addon's, built once here.
if (process.platform === "darwin") process.env[BUILT_ADDON] = buildAddon();

// The same short folder as `.github/scripts/run-tests.mjs`: some tests put a Unix socket under it,
// and a socket path holds 103 bytes on macOS.
const folder = mkdtempSync("/tmp/pt-");
chownSync(folder, process.getuid?.() ?? 0, process.getgid?.() ?? 0);

const started = Date.now();
const child = spawn(
  binary,
  [
    "--import=./test/support/electron-sha3.ts",
    "--test",
    "--test-timeout=300000",
    ...reporterArgs(process.env),
    ...process.argv.slice(2),
    ...FOLDERS.map((name) => `${name}/*.test.ts`),
  ],
  {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", TMPDIR: folder, TMP: folder, TEMP: folder },
  },
);

// A stop reaches the tests, and the child's end then removes the folder.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGALRM"] as const) {
  process.on(signal, () => child.kill(signal === "SIGINT" ? "SIGINT" : "SIGTERM"));
}

child.on("error", (error) => {
  console.error(`pardner: could not run the Electron binary: ${error.message}`);
  rmSync(folder, { recursive: true, force: true });
  process.exit(1);
});

child.on("exit", (code) => {
  rmSync(folder, { recursive: true, force: true });
  console.log(`test:electron-node: ${((Date.now() - started) / 1000).toFixed(1)} s, exit ${code}`);
  process.exit(code ?? 1);
});
